import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))

function router(dir, ...args) {
  return spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HECTOR_ROUTER_DIR: dir } })
}

const ledger = (dir) => readFileSync(join(dir, 'routing.jsonl'), 'utf8')
const rows = (dir) => ledger(dir).trim().split('\n').map(JSON.parse)
const report = (dir) => JSON.parse(router(dir, 'report').stdout)

test('a price is optional, validated before the write and never invented', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-cost-'))
  t.after(() => rmSync(dir, { recursive: true }))
  assert.equal(router(dir, 'record', 'feature', '3', 'mistral-5-0-nano', '1').status, 0)
  assert.equal(router(dir, 'record', 'feature', '3', 'mistral-5-0-nano', '0', '--cost-usd', '0.25').status, 0)
  const [unknown, known] = rows(dir)
  assert.equal('costUsd' in unknown, false)
  assert.equal(known.costUsd, 0.25)
  assert.deepEqual([unknown.result, known.result], ['1', '0'])

  const before = ledger(dir)
  // 400 nines pass the shape of a decimal and still overflow a double, which JSON would write as null.
  for (const bad of ['-1', '.5', '1e3', 'Infinity', 'NaN', '0x10', '1.2.3', '5.', '', '9'.repeat(400)]) {
    assert.equal(router(dir, 'record', 'feature', '3', 'mistral-5-0-nano', '0', '--cost-usd', bad).status, 1, bad)
  }
  // The flag belongs to the record paths only, and a refused write leaves the ledger as it was.
  assert.equal(router(dir, 'pick', 'feature', '3', '--cost-usd', '1').status, 1)
  assert.equal(router(dir, 'drop', 'ab12cd34', 'reason', '--cost-usd', '1').status, 1)
  assert.equal(ledger(dir), before)
})

test('report takes no argument and never groups a number and a string base apart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-arity-'))
  t.after(() => rmSync(dir, { recursive: true }))
  for (const extra of [['bogus'], ['feature', '3']]) assert.equal(router(dir, 'report', ...extra).status, 1, extra.join(' '))
  mkdirSync(join(dir, 'pending'), { recursive: true })
  writeFileSync(join(dir, 'pending', 'ab12cd34.json'), JSON.stringify({ kind: 'feature', base: 3, model: 'mistral-5-0-nano' }))
  assert.equal(router(dir, 'record', 'ab12cd34', '0').status, 0)
  assert.equal(router(dir, 'record', 'feature', '3', 'mistral-5-0-nano', '0', '--cost-usd', '1.5').status, 0)
  const [group] = report(dir).groups
  assert.deepEqual([group.base, group.samples, group.costSamples, group.meanCostUsd], ['3', 2, 1, 1.5])
})

test('report groups by kind, base and model, and reads rework from the result', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-report-'))
  t.after(() => rmSync(dir, { recursive: true }))
  // A row from before prices existed, a run-style row whose outcome is rework while its fixes field says 0,
  // a failure, a dropped delegation that is not a sample at all, and one known price.
  appendFileSync(join(dir, 'routing.jsonl'), [
    { kind: 'feature', base: '3', model: 'mistral-5-0-nano', result: '0' },
    { kind: 'feature', base: '3', model: 'mistral-5-0-nano', result: '2', fixes: 0 },
    { kind: 'feature', base: '3', model: 'mistral-5-0-nano', result: 'failed', fixes: 3 },
    { kind: 'feature', base: '3', model: 'mistral-5-0-nano', result: 'dropped', reason: 'changed requirements' },
    { kind: 'bugfix', base: '2', model: 'mistral-5-0-flash', result: '0', costUsd: 0.5 },
    // A group that only failed must not look clean: no rework, but a failure rate of 1.
    { kind: 'test', base: '4', model: 'zai-glm-5-3', result: 'failed' },
  ].map((row) => JSON.stringify(row) + '\n').join(''))
  const groups = report(dir).groups
  assert.deepEqual(groups, [
    { kind: 'bugfix', base: '2', model: 'mistral-5-0-flash', samples: 1, firstPass: 1, failures: 0, rework: 0, costSamples: 1, firstPassRate: 1, reworkRate: 0, failureRate: 0, meanCostUsd: 0.5 },
    { kind: 'feature', base: '3', model: 'mistral-5-0-nano', samples: 3, firstPass: 1, failures: 1, rework: 1, costSamples: 0, firstPassRate: 1 / 3, reworkRate: 1 / 3, failureRate: 1 / 3, meanCostUsd: null },
    { kind: 'test', base: '4', model: 'zai-glm-5-3', samples: 1, firstPass: 0, failures: 1, rework: 0, costSamples: 0, firstPassRate: 0, reworkRate: 0, failureRate: 1, meanCostUsd: null },
  ])
})

test('the mean cost covers known prices only and report leaves pick decisions alone', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-mean-'))
  t.after(() => rmSync(dir, { recursive: true }))
  for (const cost of ['1.10', '0.20', null]) {
    const args = ['record', 'test', '4', 'zai-glm-5-3', '0']
    assert.equal(router(dir, ...args, ...(cost === null ? [] : ['--cost-usd', cost])).status, 0)
  }
  const before = router(dir, 'pick', 'test', '4').stdout
  const [group] = report(dir).groups
  assert.deepEqual([group.samples, group.costSamples, group.meanCostUsd], [3, 2, 0.65])
  assert.equal(router(dir, 'pick', 'test', '4').stdout.toString(), before.toString())
})

test('a row carries its delegation context, leaves unknown values out and never changes a pick', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-context-'))
  t.after(() => rmSync(dir, { recursive: true }))
  mkdirSync(join(dir, 'pending'))
  const pending = (id, extra) => writeFileSync(join(dir, 'pending', id + '.json'),
    JSON.stringify({ kind: 'feature', base: '3', model: 'deepseek-v4-1-flash-1017', ...extra }))
  const context = { thinking: 'high', userModel: true, startedAt: '2026-12-27T00:00:00.000Z' }
  pending('ab12cd34', context)
  pending('ab12cd35', {}) // written before the context fields existed
  pending('ab12cd36', { thinking: null, userModel: null, startedAt: null })
  assert.equal(router(dir, 'record', 'ab12cd34', '0').status, 0)
  assert.equal(router(dir, 'record', 'ab12cd35', '0').status, 0)
  assert.equal(router(dir, 'record', 'ab12cd36', '0').status, 0)
  const last = router(dir, 'record', 'feature', '3', 'mistral-5-0-flash', '1')
  assert.equal(last.status, 0)
  const written = rows(dir)
  const common = { kind: 'feature', base: '3', model: 'deepseek-v4-1-flash-1017', result: '0' }
  assert.deepEqual(written.map(({ at, ...row }) => row), [
    { ...common, id: 'ab12cd34', ...context },
    { ...common, id: 'ab12cd35' },
    { ...common, id: 'ab12cd36' },
    { ...common, model: 'mistral-5-0-flash', result: '1' },
  ])
  for (const { at } of written) assert.equal(new Date(at).toISOString(), at)

  const picked = router(dir, 'pick', 'feature', '3').stdout.toString()
  assert.equal(last.stdout.toString(), picked)
  writeFileSync(join(dir, 'routing.jsonl'), written.map(({ kind, base, model, result, at }) => JSON.stringify({ kind, base, model, result, at }) + '\n').join(''))
  assert.equal(router(dir, 'pick', 'feature', '3').stdout.toString(), picked)
})

test('only a recorded 0 is a first pass, never an unreadable result', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-result-'))
  t.after(() => rmSync(dir, { recursive: true }))
  writeFileSync(join(dir, 'routing.jsonl'), ['0', undefined, null, 'oops', '-1']
    .map((result) => JSON.stringify({ kind: 'feature', base: '3', model: 'mistral-5-0-nano', result }) + '\n').join(''))
  const [group] = report(dir).groups
  assert.deepEqual([group.samples, group.firstPass, group.firstPassRate], [5, 1, 1 / 5])
})

test('report on an empty ledger has no groups', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-empty-'))
  t.after(() => rmSync(dir, { recursive: true }))
  assert.deepEqual(report(dir), { groups: [] })
})
