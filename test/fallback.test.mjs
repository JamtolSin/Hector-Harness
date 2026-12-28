import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const route = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
const hook = fileURLToPath(new URL('../hooks/routing.mjs', import.meta.url))
const codex = (session, week, more) => ({ ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: session }, secondary: week === null ? null : { usedPercent: week } }, ...more })
const claude = (session, week) => `You are currently using your subscription\n\nCurrent session: ${session}% used · resets 1am\nCurrent week (all models): ${week}% used · day 3 of 7\n\nLast 24h\n  40%  Start fresh`

// Timers run 20 times faster, so the 20 s timeout takes 1 s here.
const fast = 'data:text/javascript,' + encodeURIComponent('const real = setTimeout; globalThis.setTimeout = (run, ms) => real(run, ms / 20)')

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hector-fallback-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const stub = (name, body) => {
    const file = join(dir, name + '.cjs')
    writeFileSync(file, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(join(dir, 'calls'))}, ${JSON.stringify(name)} + ' ' + process.argv.slice(2).join(' ') + '\\n')\n${body}`)
    chmodSync(file, 0o755)
    return file
  }
  const rpc = (name, answers) => stub(name, `const answers = ${JSON.stringify(answers)}
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method } = JSON.parse(line)
      console.log(JSON.stringify(method in answers ? { id, result: answers[method] } : { id, error: { message: 'refused' } }))
    })`)
  const set = ({ week = 100, codex: codexAnswer, claude: claudeText } = {}) => {
    rpc('acp', { initialize: {}, 'session/new': { sessionId: 's' }, '_account/read': { budget: { usagePercentage: 1, windows: [{ name: 'week', usagePercentage: week, resetsAt: '2999-01-01T00:00:00Z' }] } } })
    rpc('codex', { initialize: {}, ...(codexAnswer && { 'account/rateLimits/read': codexAnswer }) })
    stub('claude', claudeText === undefined ? 'process.exit(1)' : `console.log(JSON.stringify({ result: ${JSON.stringify(claudeText)} }))`)
  }
  const env = { ...process.env, HECTOR_ROUTER_DIR: dir, HECTOR_VIBE_ACP: join(dir, 'acp.cjs'), HECTOR_CODEX: join(dir, 'codex.cjs'), HECTOR_CLAUDE: join(dir, 'claude.cjs'), PATH: '/nonexistent' } // no real agent in reach
  const start = (...args) => spawnSync(process.execPath, ['--import', fast, route, ...args], { encoding: 'utf8', env })
  const pick = (base = 1) => {
    const result = start('pick', 'feature', String(base))
    assert.equal(result.status, 0, result.stderr)
    return { ...JSON.parse(result.stdout), warnings: result.stderr }
  }
  const calls = () => {
    const file = join(dir, 'calls')
    const lines = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => line.trim()).sort() : []
    rmSync(file, { force: true })
    return lines
  }
  return { dir, env, set, start, pick, stub, calls }
}
const options = { skip: process.platform === 'win32' && 'the stubs need a shebang' }

test('while Vibe is paused the agent with the most room in its fullest window works', options, t => {
  const { set, start, pick, calls } = setup(t)
  for (const [usage, expected] of [
    [{ codex: codex(16, 6), claude: claude(24, 25) }, 'gpt-6-luna'],
    [{ codex: codex(5, 80), claude: claude(60, 25) }, 'claude-haiku-5-5'],
    [{ codex: codex(30, null), claude: claude(31, 0) }, 'gpt-6-luna'],
    [{ codex: codex(40, 7), claude: claude(8, 40) }, 'gpt-6-luna'], // a tie
    [{ codex: codex(100, 6), claude: claude(99, 25) }, 'claude-haiku-5-5'],
    [{ codex: codex(1, 1, { ordinaryUsageAllowed: false }), claude: claude(99, 25) }, 'claude-haiku-5-5'],
    [{ codex: codex(100, 6), claude: claude(24, 100) }, 'orchestrator'],
  ]) {
    set(usage)
    const { next, reason, warnings } = pick()
    assert.deepEqual([next, reason, warnings], [expected, 'vibe-limit', ''], JSON.stringify(usage))
  }
  calls()
  pick()
  assert.deepEqual(calls(), ['acp', 'claude -p /usage --output-format json --no-session-persistence', 'codex app-server'])
  assert.equal(start('run', 'feature', '2', 'task', '--', process.execPath, '-e', '').status, 2)
  assert.deepEqual(calls(), ['acp'])
  set({ week: 20, codex: codex(0, 0), claude: claude(0, 0) })
  assert.deepEqual([pick().next, 'target' in pick()], ['mistral-5-0-nano', false])
  assert.deepEqual(calls(), ['acp', 'acp']) // a working Vibe needs no look at the others
})

test('the base decides the model and the effort', options, t => {
  const { set, pick } = setup(t)
  const targets = () => [1, 2, 3, 4].map((base) => pick(base).target)
  set({ codex: codex(0, 0), claude: claude(50, 50) })
  assert.deepEqual(targets(), [['gpt-6-luna', 'low'], ['gpt-6.2-sol', 'low'], ['gpt-6.2-sol', 'high'], ['gpt-6.3-astra', 'high']]
    .map(([model, reasoningEffort]) => ({ providerInstanceId: 'codex', model, options: { reasoningEffort } })))
  set({ codex: codex(50, 50), claude: claude(0, 0) })
  assert.deepEqual(targets(), [['claude-haiku-5-5', 'low'], ['claude-sonnet-5-6', 'low'], ['claude-sonnet-5-6', 'high'], ['claude-opus-5-6', 'high']]
    .map(([model, effort]) => ({ providerInstanceId: 'claudeAgent', model, options: { effort } })))
})

test('unknown usage never counts as room', options, t => {
  const { set, stub, pick } = setup(t)
  for (const text of [undefined, 'Session: 0% used', claude(3, 4).replace(' (all models)', ''), claude(3, 4).replace('Current session', 'Session'), claude(3, 4) + '\nCurrent session: 100% used', claude(3, 4) + '\nCurrent session: 100.0% used',
    claude(3, 4) + '\rCurrent session: 100% used', claude(3, 4) + '\u2028Current week (all models): 100% used',
    claude(3, 4).replace('Current session', 'Example: Current session'), claude(3, 4).replace('Current week', 'Example: Current week')]) {
    set({ codex: codex(98, 98), claude: text })
    const { next, warnings } = pick()
    assert.equal(next, 'gpt-6-luna', text)
    assert.match(warnings, /^claudeAgent usage unknown \(.+\)\.\n$/)
  }
  for (const answer of [undefined, {}, codex('5', 6), codex(-5, 6), codex(5, 6, { rateLimits: null }),
    codex(1, 2, { ordinaryUsageAllowed: 'false' }), codex(1, 2, { ordinaryUsageAllowed: undefined }),
    { ordinaryUsageAllowed: true, rateLimits: { primary: false, secondary: { usedPercent: 1 } } }]) {
    set({ codex: answer, claude: claude(98, 98) })
    const { next, warnings } = pick()
    assert.equal(next, 'claude-haiku-5-5', JSON.stringify(answer))
    assert.match(warnings, /^codex usage unknown \(.+\)\.\n$/)
  }
  set({ codex: codex(98, 98) })
  stub('claude', `console.log(JSON.stringify({ is_error: true, result: ${JSON.stringify(claude(0, 0))} }))`)
  assert.equal(pick().next, 'gpt-6-luna')
  set()
  assert.equal(pick().next, 'orchestrator')
})

test('an agent that hangs or fails is stopped together with what it started', options, t => {
  const { dir, set, stub, pick } = setup(t)
  set()
  for (const [stdio, end, reason] of [['inherit', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)", /no answer in time/g], ['ignore', 'process.exit(1)', /usage unknown/g]]) {
    for (const name of ['codex', 'claude'])
      stub(name, `const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: '${stdio}' })
        require('node:fs').writeFileSync(${JSON.stringify(join(dir, name + '.pid'))}, String(child.pid))
        ${end}`)
    const { next, warnings } = pick()
    assert.equal(next, 'orchestrator')
    assert.equal(warnings.match(reason)?.length, 2, warnings)
    for (const name of ['codex', 'claude'])
      assert.throws(() => process.kill(Number(readFileSync(join(dir, name + '.pid'), 'utf8')), 0), { code: 'ESRCH' }, name + end)
  }
})

test('the hook names the target, and run does not start another agent', options, t => {
  const { dir, env, set, start } = setup(t)
  const refusal = () => JSON.parse(spawnSync(process.execPath, [hook], { encoding: 'utf8', env, input: JSON.stringify({
    session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'mcp__t3-code__delegate_task',
    tool_input: { task: 'Route: feature 2', role: 'implementation', target: { providerInstanceId: 'acpRegistry_mistral_vibe', model: 'mistral-5-0-flash', options: { thinking: 'low' } } } }) }).stdout)
    .hookSpecificOutput.permissionDecisionReason
  set({ codex: codex(0, 0), claude: claude(50, 50) })
  assert.ok(refusal().endsWith('Delegate with target {"providerInstanceId":"codex","model":"gpt-6.2-sol","options":{"reasoningEffort":"low"}}.'), refusal())
  const run = start('run', 'feature', '2', 'task', '--', process.execPath, '-e', '')
  assert.deepEqual([run.status, JSON.parse(run.stdout).next], [2, 'orchestrator'])
  set({ codex: codex(100, 0), claude: claude(100, 50) })
  assert.match(refusal(), /Do this work yourself\.$/)
  assert.equal(existsSync(join(dir, 'routing.jsonl')), false)
})
