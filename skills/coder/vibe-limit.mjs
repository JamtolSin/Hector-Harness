import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'

const TIMEOUT = 20e3
const GRACE = 5e3
// The router's own tests set HECTOR_ROUTER_DIR and must never ask the real account, so there a stub has to be named.
const command = process.env.HECTOR_VIBE_ACP || (process.env.HECTOR_ROUTER_DIR ? null : 'vibe-acp')

// Sends the JSON-RPC calls one after another and settles with the last result once the program is gone.
// A call is [method, params(previous result)].
export function ask(program, args, cwd, calls) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    const kill = () => { child.kill('SIGKILL'); child.stdout.destroy() } // a grandchild may hold the pipe, and `close` waits for it
    let settle = () => reject(new Error(`${program} closed without an answer`))
    let timer = setTimeout(() => { settle = () => reject(new Error('no answer in time')); kill() }, TIMEOUT)
    const finish = (how) => {
      settle = how
      clearTimeout(timer)
      timer = setTimeout(kill, GRACE)
      child.stdin.end() // lets the program close its session
    }
    let id = 0
    const send = (result) => {
      const [method, params] = calls[id++]
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params(result) }) + '\n')
    }
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', () => { clearTimeout(timer); settle() })
    child.stdin.on('error', () => {}) // the program is gone; `close` reports it
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message
      try { message = JSON.parse(line) } catch { return }
      if (!message || message.method || message.id !== id) return
      if (message.error) finish(() => reject(new Error(message.error.message)))
      else if (id < calls.length) send(message.result)
      else finish(() => resolve(message.result))
    })
    send()
  })
}

// Returns { window, until } while Vibe is out of allowance, otherwise null. All Vibe models share the windows.
// Nothing is kept between calls: an old answer could hide a limit another session has just filled.
// Unknown usage never stops the routing.
export async function vibeLimit() {
  if (!command) return null
  try {
    const cwd = tmpdir()
    // What Vibe's own /usage shows. It needs a session but sends no prompt, so it uses no allowance.
    const account = await ask(command, [], cwd, [
      ['initialize', () => ({ protocolVersion: 1, clientCapabilities: {} })],
      ['session/new', () => ({ cwd, mcpServers: [] })],
      ['_account/read', (session) => ({ sessionId: session?.sessionId })],
    ])
    const budget = account?.budget
    if (typeof budget?.usagePercentage !== 'number') throw new Error('no budget in the answer')
    if (budget.paygEnabled) return null // more use is billed, not stopped
    const full = [{ name: 'month', usagePercentage: budget.usagePercentage, resetsAt: budget.resetAt }, ...budget.windows ?? []]
      .filter(({ usagePercentage }) => usagePercentage >= 100)
      .map(({ name, resetsAt }) => ({ window: name, until: Number.isNaN(Date.parse(resetsAt)) ? null : new Date(resetsAt).toISOString() }))
      .filter(({ until }) => !until || Date.parse(until) > Date.now())
    // Vibe works again when the last full window opens. One without a time may be that one.
    const opens = ({ until }) => until ? Date.parse(until) : Infinity
    return full.sort((a, b) => opens(b) > opens(a) ? 1 : -1)[0] ?? null
  } catch (error) {
    console.error(`Vibe usage unknown (${error.message}).`)
    return null
  }
}
