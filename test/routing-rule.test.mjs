import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
const DAY = 864e5
const NOW = Date.parse('2027-03-01T00:00:00.000Z')
const models = { N: 'mistral-5-0-nano', F: 'mistral-5-0-flash', D: 'deepseek-v4-1-flash-1017', G: 'zai-glm-5-3', O: 'orchestrator' }
const clock = 'data:text/javascript,Date.now = () => Number(process.env.NOW)'

// 'D00 Fx@7' is DeepSeek 0, DeepSeek 0, then Flash failed 7 days ago. '-' is a dropped delegation.
const history = (text) => text.split(' ').filter(Boolean).flatMap((word) => {
  const [, model, outcomes, days = '0'] = word.match(/^([NFDG])([\dx-]+?)(?:@(-?[\d.]+))?$/)
  return [...outcomes].map((each) => ({ kind: 'feature', model: models[model],
    result: { x: 'failed', '-': 'dropped' }[each] ?? each, at: new Date(NOW - Number(days) * DAY).toISOString() }))
})

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hector-rule-'))
  t.after(() => rmSync(dir, { recursive: true }))
  return (base, rows, { not = '', now = NOW } = {}) => {
    writeFileSync(join(dir, 'routing.jsonl'), rows.map((row) => JSON.stringify({ base: String(base), ...row }) + '\n').join(''))
    const result = spawnSync(process.execPath, ['--import', clock, script, 'pick', 'feature', String(base), ...(not && ['not', ...[...not].map((each) => models[each])])],
      { encoding: 'utf8', env: { ...process.env, HECTOR_ROUTER_DIR: dir, NOW: String(now) } })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
}
const minute = 1 / 1440

test('the cheapest good model wins, and evidence decides who is good', t => {
  const pick = setup(t)
  for (const [base, ledger, expected] of [
    [1, '', 'N'], [2, '', 'F'], [3, '', 'D'], [4, '', 'G'],
    // One result never makes a model good. A trial goes one tier down, and only when every retained result is clean.
    [3, 'D0', 'D'], [3, 'D00', 'F'], [3, 'D100', 'D'], [3, 'D100000', 'F'], [4, 'N0', 'G'], [4, 'N00', 'N'],
    // A trial gets two samples.
    [3, 'D00 F1', 'F'], [3, 'D00 F2', 'F'], [3, 'D00 F11', 'F'], [3, 'D00 F20', 'F'], [3, 'D00 F21', 'D'], [3, 'D00 F00', 'N'],
    [3, 'D00 F3', 'D'], [3, 'D00 F--', 'F'],
    // Without a good model: the first new one from the base upward, never below it.
    [3, 'D22', 'G'], [3, 'D22 G22', 'O'], [3, 'F22 G22', 'D'], [3, 'D22 G22 N11', 'N'], [3, 'D11 G00', 'D'], [3, 'D12 G00', 'G'],
    // Only the last five count.
    [1, 'N2220000', 'N'], [1, 'N0000022', 'N'], [1, 'N0000222', 'F'],
    // The real feature 4 history, and one more clean Flash result: one tier down, not two.
    [4, 'G1100x D00 G01 F012210', 'D'], [4, 'G1100x D00 G01 F0122100', 'F'],
  ]) assert.equal(pick(base, history(ledger)).next, models[expected], `base ${base}: ${ledger}`)
})

test('a failed model rests for 7 days and a sample is forgotten after 30', t => {
  const pick = setup(t)
  for (const [base, ledger, expected, samples] of [
    [4, 'Gx', 'O', 1], [4, `Gx@${7 - minute}`, 'O', 1], [4, 'Gx@7', 'G', 1], [4, 'G000x@7', 'G', 4],
    [3, `D00 Fx@${7 - minute}`, 'D', 3], [3, 'D00 Fx@7', 'F', 3],
    // A mean above 1 outlasts the rest.
    [4, 'G0x@7', 'O', 2], [4, `G0x@${30 - minute}`, 'O', 2], [4, 'G0x@30', 'G', 0],
    // Ledger order decides which result is the last one, `at` only its age.
    [4, 'Gx@1 G000@8', 'G', 4], [4, 'G000@8 Gx@1', 'O', 4],
    // A date in the future is no evidence.
    [4, 'Gx@-1', 'G', 0],
  ]) {
    const { next, samples: counted } = pick(base, history(ledger))
    assert.deepEqual([next, counted], [models[expected], samples], `base ${base}: ${ledger}`)
  }
})

test('a retry skips the models that failed this task and never tries a cheaper unproven one', t => {
  const pick = setup(t)
  for (const [base, ledger, not, expected] of [
    // A parallel success hid the failure, or later ones pushed it out of the window.
    [1, 'N00x0', '', 'N'], [1, 'N00x0', 'N', 'F'], [1, 'N00x00000', 'N', 'F'], [1, 'N00x0 Fx', 'NF', 'D'],
    [4, 'D00 Gx', 'G', 'D'], [4, 'Gx@8', 'G', 'O'], [1, 'Nx@7 Fx@7 D11 Dx', 'D', 'G'],
    [2, 'Dx', 'D', 'G'], [2, '', 'F', 'D'], [1, 'F00', 'D', 'F'],
  ]) assert.equal(pick(base, history(ledger), { not }).next, models[expected], `base ${base}: ${ledger} not ${not}`)
})

test('old, foreign and unreadable rows', t => {
  const pick = setup(t)
  const [clean] = history('N0')
  assert.deepEqual([pick(4, [{ ...clean, base: 4 }, clean]).next, pick(4, [{ ...clean, base: 4 }, clean]).samples], [models.N, 2])
  for (const other of [{ result: null }, { result: undefined }, { result: 'oops' }, { result: '-1' }, { model: 'some-other-model' }, { at: null }, { at: 'invalid' },
    { at: '2027-02-29T00:00:00.000Z' }, { at: { toString: 1 } }, { at: [clean.at] }, { result: 0 }, { result: ['0'] }, { base: [4] }, { kind: 'docs' }, { base: '3' }]) {
    const { next, samples } = pick(4, [clean, { ...clean, ...other }])
    assert.deepEqual([next, samples], [models.G, 1], JSON.stringify(other))
  }
  // Rows from before `at` existed count as 2026-12-27.
  const undated = [{ kind: 'feature', model: models.G, result: 'failed' }]
  const at = (date) => pick(4, undated, { now: Date.parse(date) }).next
  assert.equal(at('2027-01-02T23:59:59.999Z'), models.O)
  assert.equal(at('2027-01-03T00:00:00.000Z'), models.G)
})

test('the output has no score, and a retry needs known models', t => {
  const pick = setup(t)
  assert.deepEqual(pick(3, history('D0')), { kind: 'feature', base: 3, samples: 1, next: models.D, thinking: 'high' })
  const status = (...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HECTOR_ROUTER_DIR: join(tmpdir(), 'hector-none') } }).status
  assert.equal(status('pick', 'feature', '3', 'not', models.D, models.G), 0)
  for (const args of [['pick', 'feature', '3', 'not'], ['pick', 'feature', '3', 'not', 'glm'], ['pick', 'feature', '3', models.D],
    ['run', 'feature', '3', 'not', 'task', '--', 'true'], ['record', 'feature', '3', 'not', models.D, '0']]) assert.equal(status(...args), 1, args.join(' '))
  // The word before `--` is the task, whatever it says.
  const vibe = `data:text/javascript,${encodeURIComponent("import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; const { spawnSync } = cp; cp.spawnSync = (cmd, ...rest) => cmd === 'vibe' ? { status: 0 } : spawnSync(cmd, ...rest); syncBuiltinESMExports()")}`
  const dir = mkdtempSync(join(tmpdir(), 'hector-task-'))
  t.after(() => rmSync(dir, { recursive: true }))
  for (const words of [['not'], ['not', models.N, models.F]]) {
    const ran = spawnSync(process.execPath, ['--import', vibe, script, 'run', 'docs', '1', ...words, '--', process.execPath, '-e', ''], { encoding: 'utf8', env: { ...process.env, HECTOR_ROUTER_DIR: dir } })
    assert.equal(ran.status, 0, ran.stderr)
  }
  // Every model excluded: `run` stops before it starts a worker.
  assert.equal(status('run', 'feature', '4', 'not', models.G, 'task', '--', 'true'), 2)
})
