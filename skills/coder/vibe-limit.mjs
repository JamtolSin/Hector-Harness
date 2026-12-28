import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const FRESH = 5 * 60e3
const TIMEOUT = 20e3
// The router's own tests set HECTOR_ROUTER_DIR and must never ask the real account, so there a stub has to be named.
const command = process.env.HECTOR_VIBE_ACP || (process.env.HECTOR_ROUTER_DIR ? null : 'vibe-acp')

// `account/read` is what Vibe's own /usage shows. It needs a session but sends no prompt, so it uses no allowance.
function readBudget(cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [], { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    const timer = setTimeout(() => { child.kill(); reject(new Error('no answer in time')) }, TIMEOUT)
    const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', () => { clearTimeout(timer); reject(new Error('vibe-acp closed without an answer')) }) // no effect after resolve
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message
      try { message = JSON.parse(line) } catch { return }
      if (!message || message.method) return
      if (message.error) reject(new Error(`vibe-acp: ${message.error.message}`))
      else if (message.id === 1) return send(2, 'session/new', { cwd, mcpServers: [] })
      else if (message.id === 2) return send(3, '_account/read', { sessionId: message.result?.sessionId })
      else if (message.id === 3) resolve(message.result?.budget)
      else return
      child.stdin.end() // lets Vibe close its session; the timer stops it if it hangs
    })
    send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} })
  })
}

// The full window that opens last, or null while Vibe can work. All Vibe models share these windows.
function fullWindow({ usagePercentage, resetAt, paygEnabled, windows = [] }) {
  if (paygEnabled) return null // more use is billed, not stopped
  const full = [{ name: 'month', usagePercentage, resetsAt: resetAt }, ...windows]
    .filter((window) => window.usagePercentage >= 100)
    .map(({ name, resetsAt }) => ({ window: name, until: Number.isNaN(Date.parse(resetsAt)) ? null : new Date(resetsAt).toISOString() }))
  return full.sort((a, b) => Date.parse(b.until ?? 0) - Date.parse(a.until ?? 0))[0] ?? null
}

// Returns { window, until } while Vibe is out of allowance, otherwise null. An unreadable budget never stops the routing.
export async function vibeLimit(dir) {
  if (!command) return null
  const file = join(dir, 'vibe-limit.json')
  let saved = null
  try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch { /* no or broken cache: ask again */ }
  const reopened = saved?.limit?.until && Date.now() >= Date.parse(saved.limit.until)
  const age = Date.now() - saved?.checkedAt
  if (age >= 0 && age < FRESH && !reopened) return saved.limit
  try {
    mkdirSync(dir, { recursive: true })
    const budget = await readBudget(dir)
    if (typeof budget?.usagePercentage !== 'number') throw new Error('no budget in the answer')
    const limit = fullWindow(budget)
    writeFileSync(file, JSON.stringify({ checkedAt: Date.now(), limit }) + '\n')
    return limit
  } catch (error) {
    console.error(`Vibe usage unknown (${error.message}).`)
    return saved?.limit?.until && !reopened ? saved.limit : null // a limit known to last is still there
  }
}
