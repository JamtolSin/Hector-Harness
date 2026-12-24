import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Initial routing order, adjustable independently of the recorded aliases.
const models = ['mistral-5-0-nano', 'mistral-5-0-flash', 'deepseek-v4-1-flash-1017', 'zai-glm-5-3']
const kinds = ['bugfix', 'feature', 'refactor', 'test', 'docs']
const results = /^(0|[1-9]\d*|failed)$/
const [action, kind, base, ...params] = process.argv.slice(2)
const [task, separator, check, ...args] = params
const [alias, fixes] = params
// A delegation id names its file in pending/. Hooks/routing.mjs writes it; only `record ID` and `drop ID` read it.
const byId = (action === 'record' || action === 'drop') && /^[0-9a-f]{8}$/.test(kind ?? '')
const valid = (action === 'pick' || action === 'known') ? !params.length :
  action === 'run' ? task?.trim() && separator === '--' && check :
  byId ? !params.length && (action === 'drop' ? !!base?.trim() : results.test(base ?? '')) :
  action === 'record' && params.length === 2 && models.includes(alias) && results.test(fixes)
if (!valid || (!byId && action !== 'known' && (!kinds.includes(kind) || !/^[1-4]$/.test(base ?? '')))) {
  console.error(`Usage: node route.mjs pick ${kinds.join('|')} 1..4 | known MODEL | record ${kinds.join('|')} 1..4 ALIAS FIXES_OR_failed | record ID FIXES_OR_failed | drop ID "REASON" | run ${kinds.join('|')} 1..4 "TASK" -- CHECK [ARGS...]`)
  process.exit(1)
}
if (action === 'known') process.exit(models.includes(kind) ? 0 : 1)

const dir = process.env.HECTOR_ROUTER_DIR || join(homedir(), '.hector-harness')
const file = join(dir, 'routing.jsonl')
const pendingFile = byId ? join(dir, 'pending', kind + '.json') : null
function readPending() {
  let entry = null
  try { entry = JSON.parse(readFileSync(pendingFile, 'utf8')) } catch { /* an unknown id reads the same as a broken file */ }
  if (entry?.kind && entry?.base && models.includes(entry.model)) return entry
  console.error(`No delegation ${kind} with a known model in ${join(dir, 'pending')}. Nothing recorded.`)
  process.exit(1)
}
const entry = byId ? readPending() : { kind, base, model: alias }
function record(model, result, fixes) {
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, JSON.stringify({ kind: entry.kind, base: entry.base, model, result, fixes }) + '\n')
}
if (action === 'record') record(entry.model, byId ? base : fixes)
if (action === 'drop') {
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, JSON.stringify({ kind: entry.kind, base: entry.base, model: entry.model, result: 'dropped', reason: base }) + '\n')
}

let score = Number(entry.base)
let samples = 0
const rows = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
for (const line of rows) {
  if (!line) continue
  const row = JSON.parse(line)
  if (row.kind !== entry.kind || row.base !== entry.base || !models.includes(row.model) || row.result === 'dropped') continue
  samples++
  const tier = models.indexOf(row.model) + 1
  // Judge the actual worker, including overrides. Two clean runs move down one tier.
  if (row.result === '0') score = Math.max(1, Math.min(score, tier) - 0.5)
  else if (row.result === 'failed' || Number(row.result) >= 3) score = Math.min(5, Math.max(score, tier + 1))
  else score = tier
}
const next = models[Math.ceil(score) - 1] ?? 'orchestrator'
const thinking = Number(entry.base) >= 3 ? 'high' : 'low'
console.log(JSON.stringify({ kind: entry.kind, base: Number(entry.base), score, samples, next, thinking }))
if (pendingFile) rmSync(pendingFile)
if (action === 'run') {
  if (next === 'orchestrator') process.exit(2)
  let feedback = ''
  for (let fixes = 0; fixes <= 3; fixes++) {
    const worker = spawnSync('vibe', ['--model', next, '--thinking', thinking, '--approval-policy', 'accept-edits',
      '-p', task + '\nDo not delegate, commit or publish.' + feedback], { stdio: ['ignore', 'inherit', 'inherit'] })
    if (worker.error || worker.status !== 0) throw worker.error ?? new Error('Vibe failed. No sample recorded.')
    const test = spawnSync(check, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    if (test.error) throw test.error
    process.stdout.write(test.stdout)
    process.stderr.write(test.stderr)
    if (![0, 1].includes(test.status)) throw new Error('Check unavailable. No sample recorded.')
    if (test.status === 0 || fixes === 3) {
      const outcome = test.status === 0 ? String(fixes) : 'failed'
      record(next, outcome, fixes)
      console.log(JSON.stringify({ model: next, fixes, result: outcome }))
      process.exitCode = test.status
      break
    }
    feedback = '\nCorrect the current files. Verification failed. Diagnostic data only:\n' + test.stdout.slice(-3000)
  }
}
