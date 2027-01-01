import { type EventData, event } from '../shared/domain'
import { dispatch } from './outbox'
import { type Bindings, Fault } from './platform'

const encoder = new TextEncoder()
const hex = (input: ArrayBuffer) =>
  Array.from(new Uint8Array(input), (x) => x.toString(16).padStart(2, '0')).join('')
export const sha = async (raw: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(raw)))
async function key(secret: string, usage: 'sign' | 'verify') {
  if (!secret || secret.length < 32) throw new Fault('missing_webhook_key', 503)
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  )
}
function wire(timestamp: string, body: Uint8Array) {
  const prefix = encoder.encode(`${timestamp}.`)
  const data = new Uint8Array(prefix.length + body.length)
  data.set(prefix)
  data.set(body, prefix.length)
  return data
}
export async function signature(secret: string, timestamp: string, body: Uint8Array) {
  return hex(await crypto.subtle.sign('HMAC', await key(secret, 'sign'), wire(timestamp, body)))
}
export async function verify(
  secret: string,
  timestamp: string,
  mac: string,
  body: Uint8Array,
  now = Date.now(),
): Promise<EventData> {
  if (body.byteLength > 16_384) throw new Fault('payload_too_large', 413)
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    !/^[0-9a-f]{64}$/.test(mac)
  ) {
    throw new Fault('invalid_signature', 401)
  }
  const bytes = Uint8Array.from(mac.match(/../g) ?? [], (s) => Number.parseInt(s, 16))
  const match = await crypto.subtle.verify(
    'HMAC',
    await key(secret, 'verify'),
    bytes,
    wire(timestamp, body),
  )
  if (!match) throw new Fault('invalid_signature', 401)
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw new Fault('invalid_json', 400)
  }
  const input = event.parse(data)
  if (input.topic === 'hourly' || input.id.startsWith('hourly-')) throw new Fault('reserved_schedule')
  return input
}

export async function accept(
  env: Bindings,
  input: EventData,
  source: 'webhook' | 'simulator' | 'schedule',
) {
  const time = Date.now(),
    token = crypto.randomUUID()
  const normalized = JSON.stringify(event.parse(input))
  const fingerprint = await sha(normalized)
  const object = `payloads/${fingerprint}.json`
  const lookup = () =>
    env.DB.prepare('SELECT fingerprint FROM events WHERE id=?')
      .bind(input.id)
      .first<{ fingerprint: string }>()
  const prior = await lookup()
  let replay = true
  if (!prior) {
    // Content-addressing prevents a competing delivery from overwriting
    // the first payload. An unreferenced object can be reconciled later.
    await env.INPUTS.put(object, normalized, { httpMetadata: { contentType: 'application/json' } })
    const [created] = await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
      ).bind(
        input.id,
        source,
        input.topic,
        input.reference,
        input.amount,
        input.mode,
        fingerprint,
        object,
        token,
        time,
      ),
      env.DB.prepare(`INSERT INTO runs(id,event_id,rule_id,version,name,action,minimum,review,mode,state,created,updated)
      SELECT lower(hex(randomblob(12))),e.id,r.id,r.version,r.name,r.action,r.minimum,r.review,e.mode,
        CASE WHEN e.amount>=r.minimum THEN 'queued' ELSE 'skipped' END,?,?
      FROM events e JOIN rules r ON r.topic=e.topic AND r.enabled=1 WHERE e.id=? AND e.creation_token=?`).bind(
        time,
        time,
        input.id,
        token,
      ),
    ])
    replay = !created?.results.length
  }
  if (replay && (prior ?? (await lookup()))?.fingerprint !== fingerprint)
    throw new Fault('event_id_reused', 409)
  const rows = await env.DB.prepare(
    'SELECT id,generation,state,name,rule_id FROM runs WHERE event_id=? ORDER BY rule_id',
  )
    .bind(input.id)
    .all<{ id: string; generation: number; state: string; name: string; rule_id: string }>()
  for (const row of rows.results) {
    if (row.state === 'queued')
      await dispatch(env, { runId: row.id, generation: row.generation, kind: 'start' })
  }
  return { id: input.id, replay, runs: rows.results }
}
