import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const hook = fileURLToPath(new URL('../hooks/routing.mjs', import.meta.url))
const route = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
const digest = (taskId) => createHash('sha256').update(taskId).digest('hex').slice(0, 8)

const delegation = ({ task = 'Do it.\nRoute: feature 2', model = 'mistral-5-0-flash', thinking = 'low', role = 'implementation', provider = 'acpRegistry_mistral_vibe', asString = false } = {}) => {
  const target = { providerInstanceId: provider, model, options: { thinking } }
  return { target: asString ? JSON.stringify(target) : target, role, task }
}

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hector-hook-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const transcript = join(dir, 'transcript.jsonl')
  writeFileSync(transcript, '')
  const call = (input) => {
    const result = spawnSync(process.execPath, [hook], {
      input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8',
      env: { ...process.env, HECTOR_ROUTER_DIR: dir },
    })
    return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() }
  }
  const event = (name, tool, toolInput, toolResponse, session = 'session-a') =>
    ({ session_id: session, transcript_path: transcript, hook_event_name: name, tool_name: tool, tool_input: toolInput, tool_response: toolResponse })
  const allow = (input) => {
    const result = call(input)
    assert.equal(result.status, 0, result.err)
    assert.equal(result.out, '')
    return result
  }
  const refused = (input) => {
    const result = call(input)
    assert.equal(result.status, 0, result.err)
    const output = JSON.parse(result.out).hookSpecificOutput
    assert.equal(output.permissionDecision, 'deny')
    return output.permissionDecisionReason
  }
  const pendingFiles = () => { try { return readdirSync(join(dir, 'pending')).sort() } catch { return [] } }
  const pending = (id) => JSON.parse(readFileSync(join(dir, 'pending', id + '.json'), 'utf8'))
  const routeRun = (...args) => spawnSync(process.execPath, [route, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HECTOR_ROUTER_DIR: dir },
  })
  const commit = (command = 'git commit -m "x"', session) => event('PreToolUse', 'Bash', { command }, undefined, session)
  return { dir, transcript, call, event, allow, refused, pendingFiles, pending, routeRun, commit }
}

test('a Vibe code delegation must use the model the router picks', t => {
  const { event, allow, refused } = setup(t)
  const pre = (options) => event('PreToolUse', 'mcp__t3-code__delegate_task', options)
  allow(pre(delegation()))
  assert.match(refused(pre(delegation({ model: 'mistral-5-0-nano' }))), /mistral-5-0-flash/)
  assert.match(refused(pre(delegation({ thinking: 'medium' }))), /thinking low/)
  allow(pre(delegation({ thinking: 'high' })))
  allow(pre(delegation({ asString: true })))
  assert.match(refused(pre(delegation({ model: 'zai-glm-5-3', asString: true }))), /mistral-5-0-flash/)
  assert.match(refused(pre(delegation({ task: 'Do it.' }))), /Route: KIND BASE/)
  assert.match(refused(pre(delegation({ task: 'Do it.\nRoute: fix 2' }))), /Malformed Route line/)
  assert.match(refused(pre(delegation({ task: 'Route: feature 2 zai-glm-5-3', model: 'zai-glm-5-3' }))), /Malformed Route line/)
  allow(pre(delegation({ task: 'Route: feature 2 user-model', model: 'zai-glm-5-3' })))
  allow(pre(delegation({ model: 'mistral-5-0-nano', role: 'review' })))
  allow(pre(delegation({ model: 'mistral-5-0-nano', role: 'design' })))
  allow(pre(delegation({ model: 'mistral-5-0-nano', provider: 'other-provider' })))
})

test('a retry names the failed models in its Route line', t => {
  const { event, allow, refused } = setup(t)
  const pre = (route, model) => event('PreToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: ' + route, model, thinking: 'high' }))
  assert.match(refused(pre('feature 2 not mistral-5-0-flash', 'mistral-5-0-flash')), /deepseek-v4-1-flash-1017/)
  allow(pre('feature 2 not mistral-5-0-flash', 'deepseek-v4-1-flash-1017'))
  allow(pre('feature 2 not mistral-5-0-flash deepseek-v4-1-flash-1017', 'zai-glm-5-3'))
  assert.match(refused(pre('feature 4 not zai-glm-5-3', 'zai-glm-5-3')), /no worker left/)
  // An unknown name must not switch the check off.
  assert.match(refused(pre('feature 2 not flash', 'mistral-5-0-flash')), /Malformed Route line/)
  assert.match(refused(pre('feature 2 not', 'mistral-5-0-flash')), /Malformed Route line/)
})

test('Codex tool names and transcript rows are checked like those of Claude Code', t => {
  const { transcript, event, allow, refused, commit } = setup(t)
  for (const server of ['t3_code', 't3_code_direct'])
    assert.match(refused(event('PreToolUse', `mcp__${server}__delegate_task`, delegation({ model: 'mistral-5-0-nano' }))), /mistral-5-0-flash/)
  const taskId = 'node:delegated-task:codex'
  allow(event('PostToolUse', 'mcp__t3_code_direct__delegate_task', delegation(),
    { content: [{ type: 'text', text: JSON.stringify({ taskId, childThreadId: 'thread-x', latestTerminalStatus: null }) }] }))
  allow(commit())
  writeFileSync(transcript, JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user',
    content: [{ type: 'input_text', text: `Delegated task ${taskId} done` }] } }) + '\n')
  assert.match(refused(commit()), new RegExp(`record ${digest(taskId)} `))
})

test('an exhausted router refuses and names the way out', t => {
  const { dir, event, refused } = setup(t)
  writeFileSync(join(dir, 'routing.jsonl'), JSON.stringify({ kind: 'refactor', base: '4', model: 'zai-glm-5-3', result: 'failed', at: new Date().toISOString() }) + '\n')
  const reason = refused(event('PreToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: refactor 4' })))
  assert.match(reason, /no worker left/)
  assert.match(reason, /Route: refactor 4 user-model/)
})

test('a finished delegation blocks a commit until it is recorded', t => {
  const { dir, event, allow, refused, pendingFiles, pending, routeRun, commit } = setup(t)
  const first = 'node:delegated-task:aaa'
  const second = 'node:delegated-task:bbb'
  const task = 'Do it.\nRoute: feature 2'
  const post = (response) => event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task }), response)

  // Two parallel delegations, same kind, base and model: an object response and a string holding JSON.
  allow(post({ taskId: first, childThreadId: 'thread-a', latestTerminalStatus: null }))
  allow(post(JSON.stringify({ taskId: second, childThreadId: 'thread-b', latestTerminalStatus: null })))
  const idFirst = digest(first)
  const idSecond = digest(second)
  assert.deepEqual(pendingFiles(), [idFirst + '.json', idSecond + '.json'].sort())
  const { startedAt, ...saved } = pending(idFirst)
  assert.equal(new Date(startedAt).toISOString(), startedAt)
  assert.deepEqual(saved, {
    id: idFirst, session: 'session-a', taskId: first, childThreadId: 'thread-a',
    kind: 'feature', base: '2', model: 'mistral-5-0-flash', thinking: 'low', userModel: false, finished: false,
  })

  // Workers still running never block.
  allow(commit())
  const waiting = JSON.stringify({ taskId: second, childThreadId: 'thread-b', latestTerminalStatus: 'completed' })
  allow(post([{ type: 'text', text: waiting }]))
  assert.equal(pending(idSecond).finished, true)
  const reason = refused(commit())
  assert.match(reason, new RegExp(`record ${idSecond} `))
  assert.match(reason, new RegExp(`drop ${idSecond} "reason"`))
  assert.match(reason, /feature 2 mistral-5-0-flash/)

  // Recording one by id leaves the other in place.
  const startedSecond = pending(idSecond).startedAt
  const recorded = routeRun('record', idSecond, '0')
  assert.equal(recorded.status, 0, recorded.stderr)
  assert.deepEqual(JSON.parse(recorded.stdout).samples, 1)
  assert.deepEqual(pendingFiles(), [idFirst + '.json'])
  const { at, ...row } = JSON.parse(readFileSync(join(dir, 'routing.jsonl'), 'utf8').trim())
  assert.deepEqual(row, { kind: 'feature', base: '2', model: 'mistral-5-0-flash', result: '0',
    id: idSecond, thinking: 'low', userModel: false, startedAt: startedSecond })
  assert.ok(startedSecond <= at)
  allow(commit())

  // A correction runs the same child again and its next completion blocks again.
  const again = 'node:delegated-task:aaa2'
  allow(event('PostToolUse', 'mcp__t3-code__t3_thread_send', { threadId: 'thread-a' }, { taskId: again, latestTerminalStatus: null }))
  assert.deepEqual(pendingFiles(), [idFirst + '.json'])
  assert.equal(pending(idFirst).taskId, again)
  assert.equal(pending(idFirst).finished, false)
  assert.equal(pending(idFirst).startedAt, startedAt)
  allow(commit())
  allow(event('PostToolUse', 'mcp__t3-code__t3_thread_send', { threadId: 'thread-unknown' }, { taskId: 'node:delegated-task:zzz' }))
  allow(event('PostToolUse', 'mcp__t3-code__t3_thread_send', { threadId: 'thread-a' }, { taskId: 'node:delegated-task:aaa3', latestTerminalStatus: 'completed' }))
  assert.equal(pending(idFirst).taskId, 'node:delegated-task:aaa3')
  assert.match(refused(commit()), new RegExp(`record ${idFirst} `))

  assert.equal(routeRun('record', idFirst, 'failed').status, 0)
  allow(commit())
  assert.deepEqual(pendingFiles(), [])

  // A model the router does not know could never be scored, so it is not recorded.
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task, model: 'some-other-model' }),
    { taskId: 'node:delegated-task:zzz', childThreadId: 'thread-z', latestTerminalStatus: 'completed' }))
  assert.deepEqual(pendingFiles(), [])
})

test('the saved delegation says what was really delegated and who chose the model', t => {
  const { event, allow, pending } = setup(t)
  const save = (taskId, options) => {
    allow(event('PostToolUse', 'mcp__t3-code__delegate_task', options, { taskId, childThreadId: 'thread-h', latestTerminalStatus: null }))
    return pending(digest(taskId))
  }
  const raised = save('node:delegated-task:hhh', delegation({ thinking: 'high' }))
  assert.deepEqual([raised.thinking, raised.userModel], ['high', false])
  const named = save('node:delegated-task:iii', delegation({ task: 'Route: feature 2 user-model', model: 'zai-glm-5-3', thinking: undefined }))
  assert.equal(named.userModel, true)
  const bare = delegation({ task: 'Route: feature 2 user-model' })
  delete bare.target.options
  assert.equal('thinking' in save('node:delegated-task:jjj', bare), false)
  // The hook runs after the call returns, so a call that waited for the worker has no known start.
  assert.equal('startedAt' in raised, true)
  assert.equal('startedAt' in save('node:delegated-task:kkk', { ...delegation(), mode: 'wait' }), false)
})

test('the transcript completion row blocks the commit, even after a broken line', t => {
  const { transcript, event, allow, refused, pending, commit } = setup(t)
  const taskId = 'node:delegated-task:ccc'
  const task = 'Do it.\nRoute: test 1'
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task, model: 'mistral-5-0-nano' }),
    { taskId, childThreadId: 'thread-c', latestTerminalStatus: null }))
  assert.equal(pending(digest(taskId)).finished, false)
  allow(commit())
  const broken = '{"type":"user","message":{"content":"Delegated task ' + taskId + ' '
  const row = JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: `Delegated task ${taskId} done` }] } })
  writeFileSync(transcript, [broken, row].join('\n') + '\n')
  assert.match(refused(commit()), new RegExp(`record ${digest(taskId)} `))

  const other = 'node:delegated-task:ccc2'
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: docs 1', model: 'mistral-5-0-nano' }),
    { taskId: other, childThreadId: 'thread-d', latestTerminalStatus: null }))
  writeFileSync(transcript, JSON.stringify({ type: 'user', message: { content: `Delegated task ${other} done` } }) + '\n')
  assert.match(refused(commit()), new RegExp(`record ${digest(other)} `))

  // Another session has its own delegations.
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: bugfix 1', model: 'mistral-5-0-nano' }),
    { taskId: 'node:delegated-task:eee', childThreadId: 'thread-e', latestTerminalStatus: 'completed' }, 'session-b'))
  assert.match(refused(commit(undefined, 'session-b')), /record [0-9a-f]{8}/)
})

test('a session only blocks its own commits', t => {
  const { event, allow, refused, commit } = setup(t)
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: docs 1', model: 'mistral-5-0-nano' }),
    { taskId: 'node:delegated-task:ggg', childThreadId: 'thread-g', latestTerminalStatus: 'completed' }, 'session-b'))
  allow(commit())
  assert.match(refused(commit(undefined, 'session-b')), /record [0-9a-f]{8}/)
})

test('only a real git commit command is inspected', t => {
  const { event, allow, refused } = setup(t)
  const task = 'Do it.\nRoute: feature 2'
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task }),
    { taskId: 'node:delegated-task:ddd', childThreadId: 'thread-f', latestTerminalStatus: 'completed' }))
  const run = (command, tool = 'Bash') => event('PreToolUse', tool, { command })
  for (const command of [
    'git commit -m "x"',
    'git -C "some path" commit -m x',
    'git --no-pager commit',
    'git -c user.name=x commit -m y',
    'echo hi && git commit -m x',
    'echo hi\ngit commit -m x',
    '(git commit -m x)',
    '{ git commit -m x; }',
  ]) assert.match(refused(run(command)), /record [0-9a-f]{8}/, command)
  for (const command of [
    'echo "git commit"',
    'git log --grep commit',
    'git commit-tree x',
    'git commit --dry-run',
    'git status',
    'npm run commit',
  ]) allow(run(command))
  assert.match(refused(run('git commit -m x', 'PowerShell')), /record [0-9a-f]{8}/)
})

test('drop removes the block and leaves the next pick and its samples unchanged', t => {
  const { dir, event, allow, refused, pendingFiles, routeRun, commit } = setup(t)
  const taskId = 'node:delegated-task:fff'
  const id = digest(taskId)
  const before = JSON.parse(routeRun('pick', 'test', '2').stdout)
  allow(event('PostToolUse', 'mcp__t3-code__delegate_task', delegation({ task: 'Do it.\nRoute: test 2' }),
    { taskId, childThreadId: 'thread-g', latestTerminalStatus: 'completed' }))
  assert.match(refused(commit()), new RegExp(`record ${id} `))
  const dropped = routeRun('drop', id, 'provider was unavailable')
  assert.equal(dropped.status, 0, dropped.stderr)
  assert.deepEqual(pendingFiles(), [])
  assert.deepEqual(JSON.parse(routeRun('pick', 'test', '2').stdout), before)
  const { at, startedAt, ...row } = JSON.parse(readFileSync(join(dir, 'routing.jsonl'), 'utf8').trim())
  assert.deepEqual(row, { kind: 'test', base: '2', model: 'mistral-5-0-flash', result: 'dropped', reason: 'provider was unavailable',
    id, thinking: 'low', userModel: false })
  assert.ok(startedAt <= at)
  allow(commit())
  const kept = readFileSync(join(dir, 'routing.jsonl'), 'utf8')
  assert.equal(routeRun('drop', id, '').status, 1)
  assert.equal(routeRun('drop', 'ffffffff', 'gone').status, 1)
  assert.equal(routeRun('record', 'ffffffff', '0').status, 1)
  assert.equal(readFileSync(join(dir, 'routing.jsonl'), 'utf8'), kept)
  assert.match(routeRun('record', 'ffffffff', '0').stderr, /No delegation/)
})

test('bad input allows', t => {
  const { dir, call, event } = setup(t)
  const broken = call('not json')
  assert.equal(broken.status, 0)
  assert.equal(broken.out, '')
  assert.match(broken.err, /JSON/)

  // A router that cannot start leaves the delegation alone.
  mkdirSync(join(dir, 'routing.jsonl'))
  const failed = call(event('PreToolUse', 'mcp__t3-code__delegate_task', delegation()))
  assert.equal(failed.status, 0)
  assert.equal(failed.out, '')
  assert.match(failed.err, /route\.mjs/)
})
