import { tmpdir } from 'node:os'
import { ask, start, TIMEOUT, unknown } from './vibe-limit.mjs'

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
  if (answer?.ordinaryUsageAllowed !== true) throw new Error('codex does not say whether usage is allowed')
  return [answer?.rateLimits?.primary, answer?.rateLimits?.secondary].filter((window) => window != null).map((window) => window.usedPercent)
}

// Claude Code has only text for people here. Other or double wording must read as unknown, never as free.
async function claudeUsed(program, cwd) {
  const { child, kill } = start(program, ['-p', '/usage', '--output-format', 'json', '--no-session-persistence'], cwd)
  const timer = setTimeout(kill, TIMEOUT)
  child.stdin.end() // otherwise it waits for piped text
  let out = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk })
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve)).finally(() => clearTimeout(timer))
  if (code !== 0) throw new Error(`claude ended with ${code ?? 'no answer in time'}`)
  const { is_error: failed, result } = JSON.parse(out)
  if (failed) throw new Error('claude reported an error')
  // Each label once in the whole text, and that one at the start of a line.
  return [['Current session', /^Current session: (\d+)% used/m], ['Current week (all models)', /^Current week \(all models\): (\d+)% used/m]]
    .map(([label, line]) => Number(result.split(label).length === 2 ? result.match(line)?.[1] ?? NaN : NaN))
}

// The delegate_task target of the agent with the most room in its fullest window, or null when none has room.
export async function fallback(base) {
  const rooms = await Promise.all(agents.map(async ({ providerInstanceId, stub, used }) => {
    // Like vibe-limit.mjs: the router's own tests never ask a real account.
    const program = process.env[stub] || (process.env.HECTOR_ROUTER_DIR ? null : providerInstanceId === 'codex' ? 'codex' : 'claude')
    if (!program) return 0
    try {
      const windows = await used(program, tmpdir())
      if (!windows.length || !windows.every((used) => Number.isFinite(used) && used >= 0)) throw new Error('no percentages in the answer')
      return 100 - Math.max(...windows)
    } catch (error) {
      unknown(providerInstanceId, error)
      return 0
    }
  }))
  const most = Math.max(...rooms)
  if (most <= 0) return null
  const { providerInstanceId, option, models } = agents[rooms.indexOf(most)]
  return { providerInstanceId, model: models[base - 1], options: { [option]: base >= 3 ? 'high' : 'low' } }
}
