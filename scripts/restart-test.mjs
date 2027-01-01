// Local fault drill. Stop an isolated Worker after its first simulated
// provider failure. Keep the state, wait for the two-minute stale threshold,
// restart, recover, then require one committed business effect.

import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const base = 'http://127.0.0.1:6615'
const env = { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' }
const cli = 'node_modules/.bin/wrangler'
if (await fetch(`${base}/api/health`).catch(() => null)) throw Error('Port 6615 is occupied')
await mkdir('.local', { recursive: true })
const state = await mkdtemp('.local/restart-')
const local = ['--local', '--persist-to', state]
const headers = { Origin: base, 'Content-Type': 'application/json' }
let child
async function start() {
  child = spawn(
    cli,
    [
      'dev',
      ...local,
      '--port',
      '6615',
      '--ip',
      '127.0.0.1',
      '--inspector-port',
      '9715',
      '--no-show-interactive-dev-session',
    ],
    { env, stdio: 'ignore' },
  )
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('Worker stopped')
    if ((await fetch(`${base}/api/health`).catch(() => null))?.ok) return
    await delay(150)
  }
  throw Error('Worker did not start')
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const done = once(child, 'exit')
  child.kill('SIGTERM')
  await done
}
async function post(path, body) {
  const res = await fetch(`${base}/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  assert.ok(res.ok, `${path} status ${res.status}`)
  return res.json()
}
async function signIn() {
  const res = await fetch(`${base}/api/session`)
  headers.Cookie = res.headers.get('set-cookie').split(';')[0]
  headers['X-CSRF-Token'] = (await res.json()).csrf
}
try {
  for (const args of [
    ['d1', 'migrations', 'apply', 'DB', '--force'],
    ['d1', 'execute', 'DB', '--file', 'scripts/fixtures.sql', '--yes'],
  ]) {
    execFileSync(cli, [...args, ...local], { env, stdio: 'ignore' })
  }
  await start()
  await signIn()
  const result = await post('simulate', {
    id: 'drill-interruption',
    topic: 'stock.low',
    reference: 'restart check',
    amount: 7000,
    mode: 'down',
  })
  const key = `runs/${result.runs[0].id}`
  const poll = async (check) => {
    for (let i = 0; i < 150; i++) {
      const d = await (await fetch(`${base}/api/${key}`, { headers })).json()
      if (check(d)) return d
      await delay(95)
    }
    throw Error('Status did not converge')
  }
  const initial = await poll((d) => d.attempts.length === 1)
  assert.equal(initial.run.state, 'running')
  await stop()
  console.log('Stopped after first failed attempt. Waiting for the real stale window.')
  await delay(121000)
  await start()
  await signIn()
  await post('recover', {})
  const parked = await poll((d) => d.run.state === 'dead' && d.failures[0]?.parked)
  assert.equal(parked.run.effects, 0)
  console.log('Parked:', parked.failures[0].reason)
  await post(`${key}/replay`, { generation: 1, restore: true })
  const final = await poll((d) => d.run.state === 'succeeded')
  assert.equal(final.run.generation, 2)
  assert.equal(final.run.effects, 1)
  console.log('Recovered. Generation', final.run.generation, 'effects', final.run.effects)
} finally {
  await stop()
  if (state.startsWith('.local/restart-')) await rm(state, { recursive: true, force: true })
}
