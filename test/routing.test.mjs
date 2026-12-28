import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('automatic verification records one terminal sample and excludes tool errors', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-run-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const stub = `
    import cp from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    const original = cp.spawnSync
    cp.spawnSync = (cmd, args, options) => cmd === 'vibe'
      ? { status: args[args.indexOf('--thinking') + 1] === process.env.THINKING ? Number(process.env.WORKER) : 1 }
      : original(cmd, args, options)
    syncBuiltinESMExports()
  `
  const preload = 'data:text/javascript,' + encodeURIComponent(stub)
  function run(status, worker = 0, base = '2') {
    return spawnSync(process.execPath, ['--import', preload, script, 'run', 'test', base, 'task',
      '--', process.execPath, '-e', 'process.exit(' + status + ')'], {
      env: { ...process.env, HECTOR_ROUTER_DIR: dir, WORKER: String(worker), THINKING: Number(base) >= 3 ? 'high' : 'low' }
    }).status
  }
  assert.equal(run(0), 0)
  assert.equal(run(2), 1)
  assert.equal(run(0, 1), 1)
  assert.equal(run(1), 1)
  assert.equal(run(0, 0, '3'), 0)
  const rows = readFileSync(join(dir, 'routing.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(rows.map(r => [r.base, r.result, r.fixes]), [['2', '0', 0], ['2', 'failed', 3], ['3', '0', 0]])
  assert.deepEqual(rows.map(r => [r.thinking, r.userModel, 'id' in r]), [['low', false, false], ['low', false, false], ['high', false, false]])
  for (const r of rows) {
    assert.equal(new Date(r.startedAt).toISOString(), r.startedAt)
    assert.ok(r.startedAt <= r.at)
  }
})

test('Vibe learns from verified deliveries within one kind and base', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-route-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })).next
  const deep = run('pick', 'bugfix', '3')
  const record = (model, fixes) => run('record', 'bugfix', '3', model, fixes)
  assert.equal(record(deep, '0'), deep)
  const flash = record(deep, '0')
  assert.equal(flash, 'mistral-5-0-flash')
  assert.equal(record(flash, '2'), flash)
  assert.equal(record(flash, '3'), deep)
  const glm = record(deep, 'failed')
  assert.equal(record(glm, 'failed'), 'orchestrator')
  assert.equal(run('pick', 'feature', '3'), deep)
  assert.equal(run('pick', 'bugfix', '2'), flash)
  // Without an explicit value the worker runs at its own default, which is high for most models.
  const thinking = base => JSON.parse(execFileSync(process.execPath, [script, 'pick', 'docs', base], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })).thinking
  assert.deepEqual(['1', '2', '3', '4'].map(thinking), ['low', 'low', 'high', 'high'])
  const invalid = (...args) => spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, HECTOR_ROUTER_DIR: dir }
  })
  const before = readFileSync(join(dir, 'routing.jsonl'), 'utf8')
  assert.equal(invalid('pick', 'fix', '3').status, 1)
  assert.equal(invalid('record', 'fix', '3', deep, '0').status, 1)
  assert.equal(readFileSync(join(dir, 'routing.jsonl'), 'utf8'), before)
})

test('a broken ledger line stops every action before it writes, so a retry cannot record twice', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-broken-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, HECTOR_ROUTER_DIR: dir } })
  const ledger = join(dir, 'routing.jsonl')
  const waiting = join(dir, 'pending', 'ab12cd34.json')
  const good = JSON.stringify({ kind: 'feature', base: '3', model: 'mistral-5-0-flash', result: '0' })
  mkdirSync(join(dir, 'pending'))
  writeFileSync(waiting, JSON.stringify({ kind: 'feature', base: '3', model: 'mistral-5-0-flash' }))
  for (const broken of ['{"kind":\n', '{"kind":', 'null\n', '3\n', '[]\n']) {
    const before = good + '\n' + broken
    writeFileSync(ledger, before)
    for (const args of [['record', 'ab12cd34', '0'], ['drop', 'ab12cd34', 'cancelled'], ['record', 'feature', '3', 'mistral-5-0-flash', '0'], ['pick', 'feature', '3'], ['report']]) {
      const result = run(...args)
      assert.equal(result.status, 1, args.join(' '))
      assert.equal(result.stdout, '')
      // The hook shows only the first line, so that line has to name the place.
      assert.ok(result.stderr.split('\n')[0].includes(ledger + ':2'), result.stderr)
      assert.equal(readFileSync(ledger, 'utf8'), before)
      assert.equal(existsSync(waiting), true)
    }
  }
  // After the repair the same command records once. A last line without a newline is not glued to the new row.
  writeFileSync(ledger, good)
  assert.equal(run('record', 'ab12cd34', '0').status, 0)
  assert.equal(existsSync(waiting), false)
  const rows = readFileSync(ledger, 'utf8').trim().split('\n')
  assert.equal(rows[0], good)
  assert.deepEqual(rows.map(JSON.parse).map(({ id }) => id), [undefined, 'ab12cd34'])
})

test('the ledger is read again at the write, because another process may have changed it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-changed-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const ledger = join(dir, 'routing.jsonl')
  const waiting = join(dir, 'pending', 'ab12cd34.json')
  const good = JSON.stringify({ kind: 'test', base: '2', model: 'mistral-5-0-flash', result: '0', at: new Date().toISOString() })
  // Another process appends CHANGE while the worker runs, or while `record` reads its pending file.
  const stub = `
    import cp from 'node:child_process'
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    const { spawnSync } = cp
    const { appendFileSync, readFileSync } = fs
    const change = () => appendFileSync(process.env.LEDGER, process.env.CHANGE)
    cp.spawnSync = (cmd, ...rest) => cmd === 'vibe' ? (change(), { status: 0 }) : spawnSync(cmd, ...rest)
    fs.readFileSync = (file, ...rest) => { if (file === process.env.WAITING) change(); return readFileSync(file, ...rest) }
    syncBuiltinESMExports()
  `
  const start = (spawner, change, ...args) => {
    writeFileSync(ledger, '')
    return spawner(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub), script, ...args],
      { encoding: 'utf8', env: { ...process.env, HECTOR_ROUTER_DIR: dir, LEDGER: ledger, WAITING: waiting, CHANGE: change } })
  }
  const run = (...args) => start(spawnSync, ...args)
  const work = ['run', 'test', '2', 'task', '--', process.execPath, '-e', '']

  const broken = run('bad\n', ...work)
  assert.equal(broken.status, 1)
  assert.ok(broken.stderr.includes(ledger + ':1'), broken.stderr)
  assert.equal(readFileSync(ledger, 'utf8'), 'bad\n')
  // The work is done, so its outcome is still printed and can be recorded by hand after the repair.
  assert.match(broken.stdout, /"model":"mistral-5-0-flash","fixes":0,"result":"0"/)

  // Also when the check printed more than a pipe holds and the reader is slow.
  const slow = start(spawn, 'bad\n', ...work.slice(0, -1), 'process.stdout.write("x".repeat(2 ** 21) + "\\n")')
  const closed = new Promise(resolve => slow.on('close', resolve))
  await new Promise(resolve => setTimeout(resolve, 500))
  let printed = ''
  slow.stdout.on('data', chunk => { printed += chunk })
  slow.stderr.resume()
  assert.equal(await closed, 1)
  assert.equal(printed.trim().split('\n').at(-1), '{"model":"mistral-5-0-flash","fixes":0,"result":"0"}')

  assert.equal(run(good, ...work).status, 0)
  assert.deepEqual(readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse).map(({ result }) => result), ['0', '0'])

  mkdirSync(join(dir, 'pending'))
  writeFileSync(waiting, JSON.stringify({ kind: 'test', base: '2', model: 'mistral-5-0-flash' }))
  const recorded = run(good + '\n', 'record', 'ab12cd34', '0')
  assert.equal(recorded.status, 0, recorded.stderr)
  assert.equal(JSON.parse(recorded.stdout).samples, 2)
  assert.equal(existsSync(waiting), false)
})

test('a blank line holds no sample and is ignored, with either line ending', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hector-blank-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const script = fileURLToPath(new URL('../skills/coder/route.mjs', import.meta.url))
  const good = JSON.stringify({ kind: 'test', base: '2', model: 'mistral-5-0-flash', result: '0', at: new Date().toISOString() })
  for (const end of ['\n', '\r\n']) {
    writeFileSync(join(dir, 'routing.jsonl'), good + end + end + good + end)
    const picked = spawnSync(process.execPath, [script, 'pick', 'test', '2'], { encoding: 'utf8', env: { ...process.env, HECTOR_ROUTER_DIR: dir } })
    assert.equal(picked.status, 0, picked.stderr)
    assert.equal(JSON.parse(picked.stdout).samples, 2)
  }
})
