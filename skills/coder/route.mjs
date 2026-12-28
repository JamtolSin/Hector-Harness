import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { vibeLimit } from './vibe-limit.mjs'
import { fallback } from './fallback.mjs'

// Cheapest first. The order is the routing order, adjustable independently of the recorded aliases.
const models = ['mistral-5-0-nano', 'mistral-5-0-flash', 'deepseek-v4-1-flash-1017', 'zai-glm-5-3']
const kinds = ['bugfix', 'feature', 'refactor', 'test', 'docs']
const results = /^(0|[1-9]\d*|failed)$/
// A price is optional and never invented: only a finite nonnegative decimal is accepted, and no flag means unknown.
const usd = /^(0|[1-9]\d*)(\.\d+)?$/
const [action, kind, base, ...params] = process.argv.slice(2)
const cost = action === 'record' && params[params.length - 2] === '--cost-usd' ? params.splice(-2)[1] : null
// A retry names the models that already failed this task: `not MODEL...`. The shared history cannot tell tasks apart.
// The word before `--` is the task of a `run`, whatever it says.
const end = action === 'pick' ? params.length : action === 'run' ? params.indexOf('--') - 1 : 0
const retry = end > 0 && params[0] === 'not'
const failed = retry ? params.splice(0, end).slice(1) : []
const [task, separator, check, ...args] = params
const [alias, fixes] = params
// A delegation id names its file in pending/. Hooks/routing.mjs writes it; only `record ID` and `drop ID` read it.
const byId = (action === 'record' || action === 'drop') && /^[0-9a-f]{8}$/.test(kind ?? '')
// The shape alone is not enough: 400 digits pass the pattern and `Number` turns them into Infinity, which JSON writes as null.
const priced = cost === null || (usd.test(cost) && Number.isFinite(Number(cost)))
const valid = priced && (!retry || (failed.length && failed.every((model) => models.includes(model)))) && (
  action === 'report' ? kind === undefined && base === undefined :
  (action === 'pick' || action === 'known') ? !params.length :
  action === 'run' ? task?.trim() && separator === '--' && check :
  byId ? !params.length && (action === 'drop' ? !!base?.trim() : results.test(base ?? '')) :
  action === 'record' && params.length === 2 && models.includes(alias) && results.test(fixes))
if (!valid || (!byId && !['known', 'report'].includes(action) && (!kinds.includes(kind) || !/^[1-4]$/.test(base ?? '')))) {
  console.error(`Usage: node route.mjs pick ${kinds.join('|')} 1..4 [not FAILED_MODEL...] | known MODEL | report | record ${kinds.join('|')} 1..4 ALIAS FIXES_OR_failed [--cost-usd NUMBER] | record ID FIXES_OR_failed [--cost-usd NUMBER] | drop ID "REASON" | run ${kinds.join('|')} 1..4 [not FAILED_MODEL...] "TASK" -- CHECK [ARGS...]`)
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

const DAY = 864e5
const UNDATED = '2026-12-27T00:00:00.000Z' // rows from before `at` existed
// The rule is explained in SKILL.md. Every choice comes from the last results of each model in this kind and base.
function choose() {
  const now = Date.now()
  // Only values in the form the router writes are evidence. Anything else must neither count nor throw: `record` has written by now.
  const digits = (value) => typeof value === 'number' ? String(value) : value // old rows can hold base as a number
  const age = (at = UNDATED) => {
    const time = typeof at === 'string' ? Date.parse(at) : NaN
    return !Number.isNaN(time) && new Date(time).toISOString() === at ? now - time : NaN
  }
  const cell = readLedger().rows
    .filter((row) => row.kind === entry.kind && digits(row.base) === digits(entry.base) && typeof row.result === 'string' && results.test(row.result))
    .map((row) => ({ model: row.model, cost: row.result === 'failed' ? 4 : Number(row.result), age: age(row.at) }))
    .filter(({ age }) => age >= 0 && age < 30 * DAY) // NaN fails both
  const recent = models.map((model) => cell.filter((row) => row.model === model).slice(-5))
  const states = recent.map((rows, tier) => {
    if (failed.includes(models[tier])) return 'failed'
    const last = rows.at(-1)
    if (last?.cost >= 3 && last.age < 7 * DAY) return 'resting'
    if (rows.length < 2) return 'new'
    return rows.reduce((sum, { cost }) => sum + cost, 0) <= rows.length ? 'good' : 'bad'
  })
  const samples = recent.flat().length
  const good = states.indexOf('good')
  if (good >= 0) {
    const trial = !retry && states[good - 1] === 'new' && recent[good].every(({ cost }) => cost === 0)
    return { samples, next: models[trial ? good - 1 : good] }
  }
  // Above every model that failed this task, and never below the base.
  const from = Math.max(entry.base - 1, ...failed.map((model) => models.indexOf(model) + 1))
  return { samples, next: models.find((_, tier) => tier >= from && states[tier] === 'new') ?? 'orchestrator' }
}
// Only before a dispatch: `record` and `drop` need no answer from Vibe.
const limit = action === 'pick' || action === 'run' ? await vibeLimit() : null
// `run` starts Vibe itself, so only a `pick` can name a worker of another agent.
const target = limit && action === 'pick' ? await fallback(Number(entry.base)) : null
const { samples, next: chosen } = choose() // after the wait, so it sees what other sessions recorded meanwhile
const next = limit ? target?.model ?? 'orchestrator' : chosen
const thinking = Number(entry.base) >= 3 ? 'high' : 'low'
console.log(JSON.stringify({ kind: entry.kind, base: Number(entry.base), samples, next, thinking, ...(limit && { reason: 'vibe-limit', ...limit }), ...(target && { target }) }))
if (action === 'run') {
  if (next === 'orchestrator') process.exit(2)
  context = { thinking, userModel: false, startedAt: new Date().toISOString() }
  let feedback = ''
  for (let fixes = 0; fixes <= 3; fixes++) {
    const full = fixes ? await vibeLimit() : null
    if (full) {
      console.log(JSON.stringify({ model: next, fixes: fixes - 1, reason: 'vibe-limit', ...full }))
      console.error('Vibe is out of allowance before the correction. No sample recorded.')
      process.exitCode = 2
      break
    }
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
