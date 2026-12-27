import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('automatic verification records one terminal sample and excludes tool errors', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-run-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const stub = `
    import cp from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    const original = cp.spawnSync
    cp.spawnSync = (cmd, args, options) => cmd === 'vibe'
      ? { status: args[args.indexOf('--thinking') + 1] === process.env.THINKING ? Number(process.env.WORKER) : 1 }
      : original(cmd, args, options)
    syncBuiltinESMExports()
  `
  const preload = 'data:text/javascript,' + encodeURIComponent(stub)
  function run(status, worker = 0, base = '2') {
    return spawnSync(process.execPath, ['--import', preload, script, 'run', 'test', base, 'task',
      '--', process.execPath, '-e', 'process.exit(' + status + ')'], {
      env: { ...process.env, HECTOR_ROUTER_DIR: dir, WORKER: String(worker), THINKING: Number(base) >= 3 ? 'high' : 'low' }
    }).status
  }
  assert.equal(run(0), 0)
  assert.equal(run(2), 1)
  assert.equal(run(0, 1), 1)
  assert.equal(run(1), 1)
  assert.equal(run(0, 0, '3'), 0)
  const rows = readFileSync(join(dir, 'routing.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(rows.map(r => [r.base, r.result, r.fixes]), [['2', '0', 0], ['2', 'failed', 3], ['3', '0', 0]])
  assert.deepEqual(rows.map(r => [r.thinking, r.userModel, 'id' in r]), [['low', false, false], ['low', false, false], ['high', false, false]])
  for (const r of rows) {
    assert.equal(new Date(r.startedAt).toISOString(), r.startedAt)
    assert.ok(r.startedAt <= r.at)
  }
})

test('Vibe learns from verified deliveries within one kind and base', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-route-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })).next
  const deep = run('pick', 'bugfix', '3')
  const record = (model, fixes) => run('record', 'bugfix', '3', model, fixes)
  assert.equal(record(deep, '0'), deep)
  const flash = record(deep, '0')
  assert.equal(flash, 'mistral-5-0-flash')
  assert.equal(record(flash, '2'), flash)
  assert.equal(record(flash, '3'), deep)
  const glm = record(deep, 'failed')
  assert.equal(record(glm, 'failed'), 'orchestrator')
  assert.equal(run('pick', 'feature', '3'), deep)
  assert.equal(run('pick', 'bugfix', '2'), flash)
  // Without an explicit value the worker runs at its own default, which is high for most models.
  const thinking = base => JSON.parse(execFileSync(process.execPath, [script, 'pick', 'docs', base], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })).thinking
  assert.deepEqual(['1', '2', '3', '4'].map(thinking), ['low', 'low', 'high', 'high'])
  const invalid = (...args) => spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })
  const before = readFileSync(join(dir, 'routing.jsonl'), 'utf8')
  assert.equal(invalid('pick', 'fix', '3').status, 1)
  assert.equal(invalid('record', 'fix', '3', deep, '0').status, 1)
  assert.equal(readFileSync(join(dir, 'routing.jsonl'), 'utf8'), before)
})
