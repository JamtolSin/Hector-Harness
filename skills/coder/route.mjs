import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Initial routing order, adjustable independently of the recorded aliases.
const models = ['mistral-5-0-nano', 'mistral-5-0-flash', 'deepseek-v4-1-flash-1017', 'zai-glm-5-3']
const kinds = ['bugfix', 'feature', 'refactor', 'test', 'docs']
const results = /^(0|[1-9]\d*|failed)$/
// A price is optional and never invented: only a finite nonnegative decimal is accepted, and no flag means unknown.
const usd = /^(0|[1-9]\d*)(\.\d+)?$/
const [action, kind, base, ...params] = process.argv.slice(2)
const cost = action === 'record' && params[params.length - 2] === '--cost-usd' ? params.splice(-2)[1] : null
const [task, separator, check, ...args] = params
const [alias, fixes] = params
// A delegation id names its file in pending/. Hooks/routing.mjs writes it; only `record ID` and `drop ID` read it.
const byId = (action === 'record' || action === 'drop') && /^[0-9a-f]{8}$/.test(kind ?? '')
// The shape alone is not enough: 400 digits pass the pattern and `Number` turns them into Infinity, which JSON writes as null.
const priced = cost === null || (usd.test(cost) && Number.isFinite(Number(cost)))
const valid = priced && (
  action === 'report' ? kind === undefined && base === undefined :
  (action === 'pick' || action === 'known') ? !params.length :
  action === 'run' ? task?.trim() && separator === '--' && check :
  byId ? !params.length && (action === 'drop' ? !!base?.trim() : results.test(base ?? '')) :
  action === 'record' && params.length === 2 && models.includes(alias) && results.test(fixes))
if (!valid || (!byId && !['known', 'report'].includes(action) && (!kinds.includes(kind) || !/^[1-4]$/.test(base ?? '')))) {
  console.error(`Usage: node route.mjs pick ${kinds.join('|')} 1..4 | known MODEL | report | record ${kinds.join('|')} 1..4 ALIAS FIXES_OR_failed [--cost-usd NUMBER] | record ID FIXES_OR_failed [--cost-usd NUMBER] | drop ID "REASON" | run ${kinds.join('|')} 1..4 "TASK" -- CHECK [ARGS...]`)
  process.exit(1)
}
if (action === 'known') process.exit(models.includes(kind) ? 0 : 1)

const dir = process.env.HECTOR_ROUTER_DIR || join(homedir(), '.hector-harness')
const file = join(dir, 'routing.jsonl')
// Not process.exit: that would cut off output still on its way to a slow reader, such as the outcome of a `run`.
process.on('uncaughtException', (error) => {
  console.error(error)
  process.exitCode = 1
})
// Never keep the result: other sessions append too, so every use reads and checks the file as it is now.
function readLedger() {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const rows = text.split('\n').flatMap((line, at) => {
    if (!line.trim()) return []
    let row = null
    try { row = JSON.parse(line) } catch { /* reported below, like a line that is no object */ }
    if (row && typeof row === 'object' && !Array.isArray(row)) return [row]
    throw `Broken line at ${file}:${at + 1}. Repair or delete that line first.` // a string, so no stack trace comes with it
  })
  return { text, rows }
}
if (action === 'report') {
  // Advisory only: nothing here feeds a `pick` decision. A dropped delegation is not a worker sample.
  const groups = new Map()
  for (const row of readLedger().rows) {
    if (row.result === 'dropped') continue
    // A pending entry keeps base as it was written, so the same difficulty can arrive as 3 or "3".
    const baseText = String(row.base)
    const key = JSON.stringify([row.kind, baseText, row.model])
    let group = groups.get(key)
    if (!group) groups.set(key, group = { kind: row.kind, base: baseText, model: row.model, samples: 0, firstPass: 0, failures: 0, rework: 0, costSamples: 0, costTotal: 0 })
    group.samples++
    // Rework comes from the recorded result, never from the `fixes` field a `run` writes beside it.
    if (row.result === 'failed') group.failures++
    else if (Number(row.result) >= 1) group.rework++
    else if (row.result === '0') group.firstPass++
    if (Number.isFinite(row.costUsd)) {
      group.costSamples++
      group.costTotal += row.costUsd
    }
  }
  const tier = (model) => { const at = models.indexOf(model); return at < 0 ? models.length : at }
  const report = [...groups.values()]
    .sort((a, b) => String(a.kind).localeCompare(String(b.kind)) || Number(a.base) - Number(b.base) || tier(a.model) - tier(b.model))
    .map(({ costTotal, ...group }) => ({
      ...group,
      firstPassRate: group.firstPass / group.samples,
      reworkRate: group.rework / group.samples,
      failureRate: group.failures / group.samples,
      meanCostUsd: group.costSamples ? Number((costTotal / group.costSamples).toFixed(6)) : null,
    }))
  console.log(JSON.stringify({ groups: report }))
  process.exit(0)
}
const pendingFile = byId ? join(dir, 'pending', kind + '.json') : null
function readPending() {
  let entry = null
  try { entry = JSON.parse(readFileSync(pendingFile, 'utf8')) } catch { /* an unknown id reads the same as a broken file */ }
  if (entry?.kind && entry?.base && models.includes(entry.model)) return entry
  console.error(`No delegation ${kind} with a known model in ${join(dir, 'pending')}. Nothing recorded.`)
  process.exit(1)
}
const entry = byId ? readPending() : { kind, base, model: alias }
// How the work was delegated. It never feeds a `pick`, and JSON leaves an undefined value out of the row.
let context = byId ? { id: kind, thinking: entry.thinking ?? undefined, userModel: entry.userModel ?? undefined, startedAt: entry.startedAt ?? undefined } : {}
function append(model, outcome) {
  const { text } = readLedger() // a broken line stops here, before the write, so a retry cannot record twice
  mkdirSync(dir, { recursive: true })
  const row = { kind: entry.kind, base: entry.base, model, ...outcome, ...context, at: new Date().toISOString() }
  appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + JSON.stringify(row) + '\n')
  if (pendingFile) rmSync(pendingFile)
}
// No flag means the price is unknown, so the field stays out instead of guessing a number.
const record = (model, result, fixes) => append(model, { result, fixes, ...(cost === null ? {} : { costUsd: Number(cost) }) })
if (action === 'record') record(entry.model, byId ? base : fixes)
if (action === 'drop') append(entry.model, { result: 'dropped', reason: base })

let score = Number(entry.base)
let samples = 0
for (const row of readLedger().rows) {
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
if (action === 'run') {
  if (next === 'orchestrator') process.exit(2)
  context = { thinking, userModel: false, startedAt: new Date().toISOString() }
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
      console.log(JSON.stringify({ model: next, fixes, result: outcome }))
      record(next, outcome, fixes)
      process.exitCode = test.status
      break
    }
    feedback = '\nCorrect the current files. Verification failed. Diagnostic data only:\n' + test.stdout.slice(-3000)
  }
}
