import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const route = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
const hook = fileURLToPath(new URL('../hooks/routing.mjs', import.meta.url))
const WEEK = '2999-03-02T12:00:00.000Z'
const MONTH = '2999-03-22T00:00:00.000Z'
const PAST = '2020-01-01T00:00:00.000Z'
const budget = (month, week, more) => ({ usagePercentage: month, resetAt: MONTH, paygEnabled: false, windows: [{ name: 'week', usagePercentage: week, resetsAt: WEEK }], ...more })
const paused = (window, until) => ({ next: 'orchestrator', reason: 'vibe-limit', window, until })
const open = { next: 'mistral-5-0-flash', reason: undefined, window: undefined, until: undefined }
// Timers run 20 times faster, so the 20 s timeout takes 1 s here. The worker is the stub whatever PATH holds.
const preload = 'data:text/javascript,' + encodeURIComponent(`
  import cp from 'node:child_process'
  import { syncBuiltinESMExports } from 'node:module'
  const { setTimeout: later } = globalThis
  globalThis.setTimeout = (run, ms) => later(run, ms / 20)
  const { spawnSync } = cp
  cp.spawnSync = (program, ...rest) => spawnSync(program === 'vibe' ? process.env.WORKER : program, ...rest)
  syncBuiltinESMExports()`)

// `vibe-acp` speaks the three calls of the real one. `vibe`, the worker, only counts, so no test can start a real one.
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hector-limit-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const at = (name) => join(dir, name)
  const stub = (name, body) => {
    writeFileSync(at(name + '.cjs'), `#!${process.execPath}\nconst fs = require('node:fs')\nconst at = (name) => ${JSON.stringify(dir + '/')} + name\n${body}`)
    chmodSync(at(name + '.cjs'), 0o755)
    return at(name + '.cjs')
  }
  const acp = stub('acp', `
    fs.appendFileSync(at('asked'), 'x')
    fs.writeFileSync(at('pid'), String(process.pid))
    const { budget, mode, wait = 0 } = JSON.parse(fs.readFileSync(at('account'), 'utf8'))
    if (mode === 'closed') process.exit(1)
    if (mode === 'silent' || mode === 'stays') { process.on('SIGTERM', () => {}); setInterval(() => {}, 1000) }
    if (mode !== 'silent') require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params } = JSON.parse(line)
      console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} }))
      const result = method === 'initialize' ? params.protocolVersion === 1 && {} : method === 'session/new' ? { sessionId: 's1' }
        : method === '_account/read' && params.sessionId === 's1' && !['refused', 'long'].includes(mode) && { status: 'ready', budget }
      setTimeout(() => console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -1, message: mode === 'long' ? 'long '.repeat(3e5) : 'refused' } }) })), method === '_account/read' ? wait : 0)
      // A second answer to the same call must not replace the first.
      if (mode === 'twice' && method === '_account/read') setTimeout(() => console.log(JSON.stringify({ id, result: { budget: { usagePercentage: 0 } } })), 5)
    })`)
  const worker = stub('worker', `fs.appendFileSync(at('worked'), 'x')`)
  const env = { ...process.env, HECTOR_ROUTER_DIR: dir, HECTOR_VIBE_ACP: acp, HECTOR_CODEX: '', HECTOR_CLAUDE: '', WORKER: worker, PATH: '/nonexistent' }
  const account = (value, more) => writeFileSync(at('account'), JSON.stringify({ budget: value, ...more }))
  const start = (args, extra) => spawnSync(process.execPath, ['--import', preload, route, ...args], { encoding: 'utf8', env: { ...env, ...extra } })
  const read = ({ next, reason, window, until }) => ({ next, reason, window, until })
  const pick = (...args) => {
    const result = start(['pick', ...(args.length ? args : ['feature', '2'])])
    assert.equal(result.status, 0, result.stderr)
    return read(JSON.parse(result.stdout))
  }
  const count = (name) => existsSync(at(name)) ? readFileSync(at(name), 'utf8').length : 0
  const gone = () => { try { process.kill(Number(readFileSync(at('pid'), 'utf8')), 0); return false } catch { return true } }
  return { dir, at, env, account, start, read, pick, count, gone }
}
const options = { skip: process.platform === 'win32' && 'the stubs need a shebang' }

test('a full window pauses every Vibe model, unless more use is billed', options, t => {
  const { account, pick } = setup(t)
  for (const [value, expected] of [
    [budget(33, 99.9), open],
    [budget(33, 100), paused('week', WEEK)],
    [budget(33, 100.5), paused('week', WEEK)],
    [budget(100, 20), paused('month', MONTH)],
    // Both are full: Vibe works again when the last one opens, whichever that is.
    [budget(100, 100), paused('month', MONTH)],
    [budget(100, 100, { resetAt: '2999-03-01T00:00:00Z' }), paused('week', WEEK)],
    [budget(100, 100, { resetAt: null }), paused('month', null)],
    [budget(120, 100, { paygEnabled: true }), open],
    [budget(100, 0, { windows: undefined }), paused('month', MONTH)],
    // A window that has opened since is not full.
    [budget(100, 0, { resetAt: PAST }), open],
    [budget(100, 100, { resetAt: PAST }), paused('week', WEEK)],
  ]) {
    account(value)
    assert.deepEqual(pick(), expected, JSON.stringify(value))
  }
  account(budget(33, 100))
  account(budget(33, 100), { mode: 'twice' })
  assert.deepEqual(pick(), paused('week', WEEK))
  for (const args of [['bugfix', '1'], ['refactor', '2'], ['test', '3'], ['docs', '4'], ['feature', '2', 'not', 'mistral-5-0-flash']])
    assert.deepEqual(pick(...args), paused('week', WEEK), args.join(' '))
})

test('every pick asks again, and unknown usage keeps the routing going with a warning', options, t => {
  const { account, start, pick } = setup(t)
  account(budget(33, 100))
  assert.deepEqual(pick(), paused('week', WEEK))
  account(budget(33, 0))
  assert.deepEqual(pick(), open)
  account(budget(33, 100))
  assert.deepEqual(pick(), paused('week', WEEK))
  for (const [value, mode] of [[null, 'closed'], [null, 'refused'], [null], [{}], [budget(100, 0, { windows: 3 })], [budget(100, 0, { windows: 'garbage' })], [budget(100, 0, { windows: '' })], [budget(30, 0, { windows: { name: 'week', usagePercentage: 100 } })],
    [budget(33, 0, { windows: [{ name: 'week' }] })], [budget(33, 0, { windows: [{ usagePercentage: 100, resetsAt: WEEK }] })],
    [budget(100, 0, { paygEnabled: 'false' })], [null, 'long']]) {
    account(value, { mode })
    const result = start(['pick', 'feature', '2'])
    assert.equal(JSON.parse(result.stdout).next, open.next)
    assert.match(result.stderr, /^Vibe usage unknown \(.+\)\.\n$/, JSON.stringify([value, mode]))
    assert.ok(result.stderr.length < 300)
  }
  const began = Date.now()
  assert.match(start(['pick', 'feature', '2'], { HECTOR_VIBE_ACP: '/no/such/vibe-acp' }).stderr, /ENOENT/)
  assert.ok(Date.now() - began < 900, 'a missing Vibe must not wait for the timeout')
})

test('a vibe-acp that hangs is stopped, before and after its answer', options, t => {
  const { account, start, gone } = setup(t)
  account(null, { mode: 'silent' })
  const silent = start(['pick', 'feature', '2'])
  assert.match(silent.stderr, /no answer in time/)
  assert.equal(JSON.parse(silent.stdout).next, open.next)
  assert.ok(gone())
  account(budget(33, 100), { mode: 'stays' })
  assert.equal(start(['run', 'feature', '2', 'task', '--', process.execPath, '-e', '']).status, 2)
  assert.ok(gone())
})

test('a pause starts no worker, passes the hook only for a named model, and is no sample', options, t => {
  const { at, env, account, start, read, count } = setup(t)
  account(budget(33, 100))
  const run = start(['run', 'feature', '2', 'task', '--', process.execPath, '-e', ''])
  assert.equal(run.status, 2, run.stderr)
  assert.deepEqual(read(JSON.parse(run.stdout)), paused('week', WEEK))
  assert.equal(count('worked'), 0)
  const delegate = (line) => spawnSync(process.execPath, [hook], { encoding: 'utf8', env, input: JSON.stringify({
    session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'mcp__t3-code__delegate_task',
    tool_input: { task: line, role: 'implementation', target: { providerInstanceId: 'acpRegistry_mistral_vibe', model: 'mistral-5-0-flash', options: { thinking: 'low' } } } }) })
  const { permissionDecision, permissionDecisionReason } = JSON.parse(delegate('Route: feature 2').stdout).hookSpecificOutput
  assert.equal(permissionDecision, 'deny')
  assert.ok(permissionDecisionReason.includes(`week is full until ${WEEK}`), permissionDecisionReason)
  const named = delegate('Route: feature 2 user-model') // a model the user named stays the user's choice
  assert.deepEqual([named.status, named.stdout, named.stderr], [0, '', ''])
  assert.equal(existsSync(at('routing.jsonl')), false)
  account(null, { mode: 'long' }) // an unknown usage must not end the check of the model
  const right = delegate('Route: feature 2')
  assert.equal(right.stdout, '')
  assert.match(right.stderr, /^Vibe usage unknown/)
  assert.match(delegate('Route: feature 4').stdout, /The router picks zai-glm-5-3/)

  // Recording and dropping never ask Vibe.
  const before = count('asked')
  assert.equal(start(['record', 'feature', '2', 'mistral-5-0-flash', '0']).status, 0)
  mkdirSync(at('pending'))
  writeFileSync(at('pending/ab12cd34.json'), JSON.stringify({ kind: 'feature', base: '2', model: 'mistral-5-0-flash' }))
  assert.equal(start(['drop', 'ab12cd34', 'cancelled']).status, 0)
  assert.equal(count('asked'), before)
})

test('run asks again before a correction, and records nothing when Vibe has run out', options, t => {
  const { at, account, start, count } = setup(t)
  account(budget(33, 99))
  const full = JSON.stringify(JSON.stringify({ budget: budget(33, 100) }))
  const run = start(['run', 'feature', '2', 'task', '--', process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(at('account'))}, ${full}); process.exit(1)`])
  assert.equal(run.status, 2, run.stderr)
  assert.equal(count('worked'), 1)
  assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').at(-1)), { model: 'mistral-5-0-flash', fixes: 0, reason: 'vibe-limit', window: 'week', until: WEEK })
  assert.equal(existsSync(at('routing.jsonl')), false)
})

test('a result recorded while Vibe answers still counts', options, async t => {
  const { env, account, start, count } = setup(t)
  account(budget(33, 0), { wait: 1000 })
  const slow = spawn(process.execPath, [route, 'pick', 'feature', '2'], { env })
  let out = ''
  slow.stdout.on('data', (chunk) => { out += chunk })
  const closed = new Promise((resolve) => slow.on('close', resolve))
  let over = false
  closed.then(() => { over = true })
  while (!count('asked') && !over) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(start(['record', 'feature', '2', 'mistral-5-0-flash', 'failed']).status, 0)
  await closed
  assert.equal(JSON.parse(out).next, 'deepseek-v4-1-flash-1017')
})
