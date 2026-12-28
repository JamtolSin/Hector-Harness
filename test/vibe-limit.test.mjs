import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const route = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
const hook = fileURLToPath(new URL('../hooks/routing.mjs', import.meta.url))
const MINUTE = 60e3
const NOW = Date.parse('2027-03-01T00:00:00.000Z')
const WEEK = '2027-03-02T12:00:00.000Z'
const MONTH = '2027-03-22T00:00:00.000Z'
const clock = 'data:text/javascript,' + encodeURIComponent('if (process.env.NOW) Date.now = () => Number(process.env.NOW)')
const budget = (month, week, more) => ({ usagePercentage: month, resetAt: MONTH, paygEnabled: false, windows: [{ name: 'week', usagePercentage: week, resetsAt: WEEK }], ...more })
const paused = (window, until) => ({ next: 'orchestrator', reason: 'vibe-limit', window, until })
const open = { next: 'mistral-5-0-flash', reason: undefined, window: undefined, until: undefined }

// The stub speaks the three ACP calls of the real vibe-acp and counts its starts.
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hector-limit-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const stub = join(dir, 'vibe-acp')
  writeFileSync(stub, `#!${process.execPath}
    const fs = require('node:fs')
    fs.appendFileSync(${JSON.stringify(join(dir, 'starts'))}, 'x')
    const budget = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'budget'))}, 'utf8'))
    if (budget === 'closed') process.exit(1)
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params } = JSON.parse(line)
      console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} }))
      const result = method === 'initialize' ? {} : method === 'session/new' ? { sessionId: 's1' }
        : method === '_account/read' && params.sessionId === 's1' && budget !== 'refused' ? { status: 'ready', budget } : undefined
      console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -1, message: 'refused' } }) }))
    })`)
  chmodSync(stub, 0o755)
  const env = (now) => ({ ...process.env, HECTOR_ROUTER_DIR: dir, HECTOR_VIBE_ACP: stub, NOW: String(now ?? '') })
  const account = (value) => writeFileSync(join(dir, 'budget'), JSON.stringify(value))
  const start = (args, now = NOW, extra) => spawnSync(process.execPath, ['--import', clock, route, ...args], { encoding: 'utf8', env: { ...env(now), ...extra } })
  const pick = (now, ...args) => {
    const result = start(args.length ? args : ['pick', 'feature', '2'], now)
    assert.equal(result.status, 0, result.stderr)
    const { next, reason, window, until } = JSON.parse(result.stdout)
    return { next, reason, window, until }
  }
  const starts = () => existsSync(join(dir, 'starts')) ? readFileSync(join(dir, 'starts'), 'utf8').length : 0
  const forget = () => rmSync(join(dir, 'vibe-limit.json'), { force: true })
  return { dir, env, account, start, pick, starts, forget }
}
const options = { skip: process.platform === 'win32' && 'the stub needs a shebang' }

test('a full window pauses every Vibe model, unless more use is billed', options, t => {
  const { account, pick, forget } = setup(t)
  for (const [value, expected] of [
    [budget(33, 99.9), open],
    [budget(33, 100), paused('week', WEEK)],
    [budget(100, 20), paused('month', MONTH)],
    // Both are full: Vibe works again when the last one opens.
    [budget(100, 100), paused('month', MONTH)],
    [budget(120, 100, { paygEnabled: true }), open],
    [budget(100, 0, { windows: undefined }), paused('month', MONTH)],
    [budget(100, 0, { resetAt: null }), paused('month', null)],
  ]) {
    forget()
    account(value)
    assert.deepEqual(pick(), expected, JSON.stringify(value))
  }
  account(budget(33, 100))
  forget()
  for (const args of [['bugfix', '1'], ['docs', '4'], ['feature', '2', 'not', 'mistral-5-0-flash']])
    assert.deepEqual(pick(NOW, 'pick', ...args), paused('week', WEEK), args.join(' '))
})

test('an answer counts for 5 minutes, and a pause ends at its reset time', options, t => {
  const { account, pick, starts } = setup(t)
  account(budget(33, 20))
  assert.deepEqual(pick(), open)
  account(budget(33, 100))
  assert.deepEqual(pick(NOW + 5 * MINUTE - 1), open)
  assert.equal(starts(), 1)
  assert.deepEqual(pick(NOW + 5 * MINUTE), paused('week', WEEK))
  assert.equal(starts(), 2)
  const reset = Date.parse(WEEK)
  assert.deepEqual(pick(reset - MINUTE), paused('week', WEEK))
  account(budget(33, 0))
  assert.deepEqual(pick(reset - 1), paused('week', WEEK))
  assert.equal(starts(), 3)
  assert.deepEqual(pick(reset), open) // the last answer is one minute old, but its window is over
  assert.equal(starts(), 4)
})

test('unknown usage keeps the routing going with a warning, and keeps a pause that is not over', options, t => {
  const { account, start, pick, forget } = setup(t)
  for (const value of ['closed', 'refused', null, {}]) {
    forget()
    account(value)
    const result = start(['pick', 'feature', '2'])
    assert.equal(JSON.parse(result.stdout).next, open.next)
    assert.match(result.stderr, /^Vibe usage unknown \(.+\)\.\n$/, JSON.stringify(value))
  }
  const began = Date.now()
  assert.match(start(['pick', 'feature', '2'], NOW, { HECTOR_VIBE_ACP: '/no/such/vibe-acp' }).stderr, /ENOENT/)
  assert.ok(Date.now() - began < 10e3, 'a missing Vibe must not wait for the timeout')
  account(budget(33, 100))
  pick()
  account('closed')
  assert.deepEqual(pick(NOW + 60 * MINUTE), paused('week', WEEK))
  assert.deepEqual(pick(Date.parse(WEEK)), open)
})

test('a pause stops run and the hook, and is no sample', options, t => {
  const { dir, env, account, start, starts } = setup(t)
  account(budget(33, 100, { windows: [{ name: 'week', usagePercentage: 100, resetsAt: '2999-01-01T00:00:00Z' }] }))
  const run = start(['run', 'feature', '2', 'task', '--', process.execPath, '-e', ''])
  assert.equal(run.status, 2, run.stderr)
  assert.equal(JSON.parse(run.stdout).reason, 'vibe-limit')
  const delegate = (line) => spawnSync(process.execPath, [hook], { encoding: 'utf8', env: env(), input: JSON.stringify({
    session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'mcp__t3-code__delegate_task',
    tool_input: { task: line, role: 'implementation', target: { providerInstanceId: 'acpRegistry_mistral_vibe', model: 'mistral-5-0-flash', options: { thinking: 'low' } } } }) }).stdout
  const { permissionDecision, permissionDecisionReason } = JSON.parse(delegate('Route: feature 2')).hookSpecificOutput
  assert.equal(permissionDecision, 'deny')
  assert.match(permissionDecisionReason, /Vibe is paused.*week is full until 2999-01-01T00:00:00\.000Z/)
  assert.equal(delegate('Route: feature 2 user-model'), '') // a model the user named stays the user's choice
  assert.equal(existsSync(join(dir, 'routing.jsonl')), false)
  const before = starts()
  rmSync(join(dir, 'vibe-limit.json'))
  assert.equal(start(['record', 'feature', '2', 'mistral-5-0-flash', '0']).status, 0)
  assert.equal(starts(), before) // recording never asks Vibe
})
