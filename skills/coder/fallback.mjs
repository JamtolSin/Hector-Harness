import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { ask } from './vibe-limit.mjs'

// Who works while Vibe is paused, by base 1..4.
const agents = [
  { providerInstanceId: 'codex', option: 'reasoningEffort', models: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6.3-astra'], stub: 'HECTOR_CODEX', used: codexUsed },
  { providerInstanceId: 'claudeAgent', option: 'effort', models: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-6', 'claude-opus-5-6'], stub: 'HECTOR_CLAUDE', used: claudeUsed },
]

// Both return the used percentages of the 5 hour and the week window, without sending a prompt.
async function codexUsed(program, cwd) {
  const answer = await ask(program, ['app-server'], cwd, [
    ['initialize', () => ({ clientInfo: { name: 'hector-harness', version: '1' } })],
    ['account/rateLimits/read', () => null],
  ])
  if (answer?.ordinaryUsageAllowed === false) return [100]
  return [answer?.rateLimits?.primary, answer?.rateLimits?.secondary].filter(Boolean).map((window) => window.usedPercent)
}

// Claude Code has only text for people here. Other wording must read as unknown, never as free.
async function claudeUsed(program, cwd) {
  const run = promisify(execFile)(program, ['-p', '/usage', '--output-format', 'json', '--no-session-persistence'], { cwd, timeout: 20e3, killSignal: 'SIGKILL' })
  run.child.stdin.end() // otherwise it waits for piped text
  const { stdout } = await run
  const text = JSON.parse(stdout).result
  return [/^Current session: (\d+)% used/m, /^Current week \(all models\): (\d+)% used/m].map((line) => Number(text.match(line)?.[1] ?? NaN))
}

// The delegate_task target of the agent with the most room in its fullest window, or null when none has room.
export async function fallback(base) {
  const rooms = await Promise.all(agents.map(async ({ providerInstanceId, stub, used }) => {
    // Like vibe-limit.mjs: the router's own tests never ask a real account.
    const program = process.env[stub] || (process.env.HECTOR_ROUTER_DIR ? null : providerInstanceId === 'codex' ? 'codex' : 'claude')
    if (!program) return 0
    try {
      const windows = await used(program, tmpdir())
      if (!windows.length || !windows.every(Number.isFinite)) throw new Error('no percentages in the answer')
      return 100 - Math.max(...windows)
    } catch (error) {
      console.error(`${providerInstanceId} usage unknown (${error.message.split('\n')[0]}).`)
      return 0
    }
  }))
  const most = Math.max(...rooms)
  if (most <= 0) return null
  const { providerInstanceId, option, models } = agents[rooms.indexOf(most)]
  return { providerInstanceId, model: models[base - 1], options: { [option]: base >= 3 ? 'high' : 'low' } }
}
