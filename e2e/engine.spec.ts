import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type APIRequestContext, expect, request, test } from '@playwright/test'
import type { Detail, EventData, Role, State } from '../shared/domain'

const baseURL = 'http://127.0.0.1:6415'
const secret = /^WEBHOOK_SECRET=(.+)$/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1]?.trim()
if (!secret) throw Error('Local signing key unavailable')
const contexts: APIRequestContext[] = []
type Client = { api: APIRequestContext; headers: Record<string, string> }
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.dispose()))
})
async function login(role: Role = 'operator'): Promise<Client> {
  const api = await request.newContext({ baseURL })
  contexts.push(api)
  let current = await (await api.get('/api/session')).json()
  if (role !== 'operator')
    current = await (
      await api.post('/api/session', {
        headers: { Origin: baseURL, 'X-CSRF-Token': current.csrf },
        data: { role },
      })
    ).json()
  expect(current.role).toBe(role)
  return { api, headers: { Origin: baseURL, 'X-CSRF-Token': current.csrf } }
}
const payload = (opts: Partial<EventData> = {}): EventData => ({
  id: randomUUID(),
  reference: 'ORDER-302',
  amount: 12900,
  mode: 'ready',
  topic: 'order.created',
  ...opts,
})
async function deliver(api: APIRequestContext, event: EventData, change = false) {
  const body = JSON.stringify(event)
  const stamp = String(Math.floor(Date.now() / 1000))
  const token = createHmac('sha256', secret ?? '')
    .update(`${stamp}.${body}`)
    .digest('hex')
  return api.post('/api/webhooks/demo', {
    headers: { 'X-Event-Time': stamp, 'X-Event-Signature': token, 'Content-Type': 'application/json' },
    data: body + (change ? ' ' : ''),
  })
}
const detail = async (c: Client, id: string): Promise<Detail> =>
  (await c.api.get(`/api/runs/${id}`)).json()
const path = (id: string, name: string) => `/api/runs/${id}/${name}`
async function waitState(c: Client, id: string, state: State) {
  await expect
    .poll(async () => (await detail(c, id)).run.state, {
      timeout: 17000,
      intervals: [120, 250, 500, 750],
    })
    .toBe(state)
  return detail(c, id)
}
async function start(c: Client, opts: Partial<EventData> = {}) {
  const res = await c.api.post('/api/simulate', { headers: c.headers, data: payload(opts) })
  expect(res.status()).toBe(202)
  return (await res.json()).runs[0].id as string
}
test('invalid signatures, duplicate events and changed contents have distinct outcomes', async () => {
  const c = await login(),
    event = payload({ mode: 'flaky' })
  expect((await deliver(c.api, event, true)).status()).toBe(401)
  const responses = await Promise.all([deliver(c.api, event), deliver(c.api, event)])
  expect(responses.map((r) => r.status()).sort()).toEqual([200, 202])
  const [a, b] = await Promise.all(responses.map((r) => r.json()))
  expect(a.runs[0].id).toBe(b.runs[0].id)
  expect((await deliver(c.api, { ...event, amount: 10 })).status()).toBe(409)
  const result = await waitState(c, a.runs[0].id, 'succeeded')
  expect(result.attempts.map((v) => v.result)).toEqual(['503', '503', 'created'])
  expect(result.run.effects).toBe(1)
  expect(await (await c.api.get(path(result.run.id, 'input'))).json()).toEqual(event)
})

test('the provider saved the first request but its response was lost', async () => {
  const c = await login()
  const id = await start(c, { mode: 'lost_ack' })
  const result = await waitState(c, id, 'succeeded')
  expect(result.run.effects).toBe(1)
  expect(result.attempts.map((v) => v.result)).toEqual(['timeout', 'reused'])
})

test('human choice gates a credit, is bound to one generation and cannot be overwritten', async () => {
  const c = await login(),
    reviewer = await login('reviewer')
  const id = await start(c, { topic: 'return.requested' })
  const waiting = await waitState(c, id, 'waiting')
  expect(waiting.effect).toBeNull()
  const url = path(id, 'decision')
  const data = { generation: 1, confirmed: true, decision: 'approved' }
  expect((await c.api.post(url, { headers: c.headers, data })).status()).toBe(403)
  expect(
    (
      await reviewer.api.post(url, { headers: reviewer.headers, data: { ...data, confirmed: false } })
    ).status(),
  ).toBe(422)
  expect(
    (
      await reviewer.api.post(url, { headers: reviewer.headers, data: { ...data, generation: 2 } })
    ).status(),
  ).toBe(409)
  expect((await reviewer.api.post(url, { headers: reviewer.headers, data })).status()).toBe(202)
  expect(
    (
      await reviewer.api.post(url, {
        headers: reviewer.headers,
        data: { ...data, decision: 'rejected' },
      })
    ).status(),
  ).toBe(409)
  const finished = await waitState(c, id, 'succeeded')
  expect(finished.effect?.action).toBe('credit')
  expect(finished.decisions).toHaveLength(1)
})
test('a rejected credit remains inert while an ordinary event succeeds', async () => {
  const c = await login(),
    reviewer = await login('reviewer')
  const id = await start(c, { topic: 'return.requested' })
  await waitState(c, id, 'waiting')
  const res = await reviewer.api.post(path(id, 'decision'), {
    headers: reviewer.headers,
    data: { generation: 1, confirmed: true, decision: 'rejected' },
  })
  expect(res.status()).toBe(202)
  const other = await start(c)
  await waitState(c, other, 'succeeded')
  const rejected = await detail(c, id)
  expect(rejected.run.state).toBe('rejected')
  expect(rejected.run.effects).toBe(0)
  expect(rejected.attempts).toHaveLength(0)
})
test('dead-letter parking, recovery and generation guard retain one business effect', async () => {
  const c = await login()
  const id = await start(c, { mode: 'down', topic: 'stock.low' })
  const result = await waitState(c, id, 'dead')
  expect(result.attempts).toHaveLength(3)
  expect(result.run.effects).toBe(0)
  await expect
    .poll(async () => (await detail(c, id)).failures[0]?.parked, { timeout: 12000 })
    .toBeTruthy()
  const data = { generation: 1, restore: true },
    url = path(id, 'replay')
  expect((await c.api.post(url, { headers: c.headers, data })).status()).toBe(202)
  expect((await c.api.post(url, { headers: c.headers, data })).status()).toBe(409)
  const recovered = await waitState(c, id, 'succeeded')
  expect(recovered.run.generation).toBe(2)
  expect(recovered.run.effects).toBe(1)
  expect(recovered.attempts).toHaveLength(4)
})
test('hourly bucket deduplication and immutable rule snapshots', async () => {
  const c = await login()
  const once = await c.api.post('/api/hourly', { headers: c.headers, data: {} })
  const again = await c.api.post('/api/hourly', { headers: c.headers, data: {} })
  const first = await once.json(),
    second = await again.json()
  if (first.id === second.id) expect(second.replay).toBe(true)
  await waitState(c, first.runs[0].id, 'succeeded')
  const fields = {
    name: 'Orders over 200',
    topic: 'order.created',
    action: 'notify',
    enabled: true,
    minimum: 20000,
    review: false,
  }
  const created = await c.api.post('/api/rules', { headers: c.headers, data: fields })
  expect(created.status()).toBe(201)
  const ruleId = (await created.json()).id
  const skip = await deliver(c.api, payload({ amount: 1 }))
  const runs = (await skip.json()).runs
  const short = runs.find((r: { state: string }) => r.state === 'skipped')
  expect(short).toBeTruthy()
  const rev = { version: 1, fields: { ...fields, minimum: 0, enabled: false } }
  expect((await c.api.put(`/api/rules/${ruleId}`, { headers: c.headers, data: rev })).status()).toBe(200)
  expect((await c.api.put(`/api/rules/${ruleId}`, { headers: c.headers, data: rev })).status()).toBe(409)
  expect((await detail(c, short.id)).run.minimum).toBe(20000)
  expect((await detail(c, short.id)).run.effects).toBe(0)
})

test('a replayed credit cannot inherit the previous approval', async () => {
  const c = await login(),
    reviewer = await login('reviewer')
  const id = await start(c, { mode: 'down', topic: 'return.requested' })
  const decide = (generation: number) =>
    reviewer.api.post(path(id, 'decision'), {
      headers: reviewer.headers,
      data: { generation, decision: 'approved', confirmed: true },
    })
  await waitState(c, id, 'waiting')
  expect((await decide(1)).status()).toBe(202)
  await waitState(c, id, 'dead')
  await expect
    .poll(async () => (await detail(c, id)).failures[0]?.parked, { timeout: 10000 })
    .toBeTruthy()
  expect(
    (
      await c.api.post(path(id, 'replay'), {
        headers: c.headers,
        data: { generation: 1, restore: true },
      })
    ).status(),
  ).toBe(202)
  const paused = await waitState(c, id, 'waiting')
  expect(paused.run.generation).toBe(2)
  expect(paused.run.effects).toBe(0)
  expect((await decide(1)).status()).toBe(409)
  expect((await decide(2)).status()).toBe(202)
  const ok = await waitState(c, id, 'succeeded')
  expect(ok.effect?.generation).toBe(2)
  expect(ok.run.effects).toBe(1)
  expect(ok.decisions.map((d) => d.generation)).toEqual([1, 2])
})

test('list filters use keyset pagination and reject invalid cursors or missing CSRF', async () => {
  const c = await login()
  const tag = randomUUID().slice(0, 8)
  const ids = await Promise.all([0, 1, 2].map((i) => start(c, { reference: tag + i })))
  const path = `/api/runs?rule=reserve&limit=2&q=${tag}`
  const read = async (url: string) => (await c.api.get(url)).json()
  const first = await read(path)
  expect(first.runs).toHaveLength(2)
  expect(first.next).toBeTruthy()
  const second = await read(`${path}&before=${first.next}`)
  expect(second.next).toBeNull()
  expect([...first.runs, ...second.runs].map((r) => r.id).sort()).toEqual(ids.sort())
  expect((await c.api.get(`${path}&before=invalid`)).status()).toBe(422)
  expect((await c.api.post('/api/simulate', { data: payload() })).status()).toBe(403)
  expect(
    (
      await c.api.post('/api/simulate', {
        data: payload(),
        headers: { ...c.headers, Origin: 'https://invalid.example' },
      })
    ).status(),
  ).toBe(403)
  await Promise.all(ids.map((id) => waitState(c, id, 'succeeded')))
})
