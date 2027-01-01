import { type Context, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import {
  event,
  type Role,
  type Rule,
  type Run,
  rule,
  type Session,
  scheduleEvent,
  states,
} from '../shared/domain'
import { consume, dispatch, recover } from './outbox'
import { type Bindings, columns, Fault, readRun, type Service } from './platform'
import { accept, sha, signature, verify } from './webhooks'

export { Pipeline } from './pipeline'

const app = new Hono<Service>()
const err = (code: string, status: number) =>
  Response.json({ error: code }, { status, headers: { 'Cache-Control': 'no-store' } })
const gate = (c: Context<Service>, role: Role) => {
  if (c.get('role') !== role) throw new Fault(`${role}_required`, 403)
}
async function body(c: Context<Service>): Promise<unknown> {
  if (!c.req.header('Content-Type')?.startsWith('application/json'))
    throw new Fault('json_required', 415)
  const length = Number(c.req.header('Content-Length'))
  if (!Number.isFinite(length) || length < 1 || length > 16384) throw new Fault('payload_too_large', 413)
  return c.req.json().catch(() => {
    throw new Fault('invalid_json', 400)
  })
}
const generation = z.number().int().min(1).max(10)
const decision = z.strictObject({
  generation,
  confirmed: z.literal(true),
  decision: z.enum(['approved', 'rejected']),
})

app.onError((error, c) => {
  if (error instanceof Fault) return err(error.code, error.status)
  if (error instanceof z.ZodError) return err('invalid_input', 422)
  if (error.message.includes('UNIQUE constraint failed: rules.name')) return err('duplicate_name', 409)
  console.warn(JSON.stringify({ kind: error.name, path: c.req.method, event: 'api_error' }))
  return err('service_failure', 503)
})
app.use('/api/*', async (c, next) => {
  if (
    c.env.LOCAL_DEMO !== 'enabled' ||
    !['localhost', '127.0.0.1'].includes(new URL(c.req.url).hostname)
  )
    return err('local_only', 403)
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Cache-Control', 'no-store')
  await next()
})
app.get('/api/health', (c) => c.json({ service: 'flowforge', destinations: 'simulated' }))
app.post('/api/webhooks/demo', async (c) => {
  if (!c.req.header('Content-Type')?.startsWith('application/json'))
    throw new Fault('json_required', 415)
  const length = Number(c.req.header('Content-Length'))
  if (!Number.isFinite(length) || length < 1 || length > 16384) throw new Fault('payload_too_large', 413)
  const payload = new Uint8Array(await c.req.arrayBuffer())
  const parsed = await verify(
    c.env.WEBHOOK_SECRET,
    c.req.header('X-Event-Time') ?? '',
    c.req.header('X-Event-Signature') ?? '',
    payload,
  )
  const response = await accept(c.env, parsed, 'webhook')
  return c.json(response, response.replay ? 200 : 202)
})

async function createSession(c: Context<Service>, role: Role) {
  const token = crypto.randomUUID() + crypto.randomUUID()
  const csrf = crypto.randomUUID()
  const hash = await sha(getCookie(c, 'forge') ?? '')
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE sid=?').bind(hash),
    c.env.DB.prepare('INSERT INTO sessions VALUES (?,?,?,?)').bind(
      await sha(token),
      role,
      csrf,
      Date.now() + 4 * 3600000,
    ),
  ])
  setCookie(c, 'forge', token, { path: '/', httpOnly: true, maxAge: 4 * 3600, sameSite: 'Strict' })
  return { role, csrf }
}
app.get('/api/session', async (c) => {
  const row = await c.env.DB.prepare('SELECT role,csrf FROM sessions WHERE sid=? AND expires>?')
    .bind(await sha(getCookie(c, 'forge') ?? ''), Date.now())
    .first<Session>()
  return c.json(row ?? (await createSession(c, 'operator')))
})
app.use('/api/*', async (c, next) => {
  const s = await c.env.DB.prepare('SELECT role,csrf FROM sessions WHERE sid=? AND expires>?')
    .bind(await sha(getCookie(c, 'forge') ?? ''), Date.now())
    .first<Session>()
  if (!s) return err('session_required', 401)
  if (
    c.req.method !== 'GET' &&
    (c.req.header('X-CSRF-Token') !== s.csrf || c.req.header('Origin') !== new URL(c.req.url).origin)
  )
    return err('invalid_csrf', 403)
  c.set('role', s.role)
  await next()
})
app.post('/api/session', async (c) => {
  const data = z.strictObject({ role: z.enum(['reviewer', 'operator']) }).parse(await body(c))
  return c.json(await createSession(c, data.role))
})
app.get('/api/rules', async (c) =>
  c.json({ rules: (await c.env.DB.prepare('SELECT * FROM rules ORDER BY rowid').all<Rule>()).results }),
)
app.post('/api/rules', async (c) => {
  gate(c, 'operator')
  const data = rule.parse(await body(c)),
    id = crypto.randomUUID()
  await c.env.DB.prepare('INSERT INTO rules VALUES(?,?,?,?,?,?,?,1,?)')
    .bind(
      id,
      data.name,
      data.topic,
      data.minimum,
      data.action,
      Number(data.review),
      Number(data.enabled),
      Date.now(),
    )
    .run()
  return c.json({ id }, 201)
})
app.put('/api/rules/:id', async (c) => {
  gate(c, 'operator')
  const { version, fields } = z
    .strictObject({ version: z.number().int().positive(), fields: rule })
    .parse(await body(c))
  const r = await c.env.DB.prepare(
    'UPDATE rules SET name=?,topic=?,minimum=?,action=?,review=?,enabled=?,version=version+1,updated=? WHERE id=? AND version=? RETURNING id,version',
  )
    .bind(
      fields.name,
      fields.topic,
      fields.minimum,
      fields.action,
      Number(fields.review),
      Number(fields.enabled),
      Date.now(),
      c.req.param('id'),
      version,
    )
    .first()
  if (!r) throw new Fault('revision_conflict', 409)
  return c.json(r)
})

app.post('/api/simulate', async (c) => {
  gate(c, 'operator')
  const data = event.parse(await body(c))
  const timestamp = String(Math.floor(Date.now() / 1000))
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  const mac = await signature(c.env.WEBHOOK_SECRET, timestamp, bytes)
  const signed = await verify(c.env.WEBHOOK_SECRET, timestamp, mac, bytes)
  const result = await accept(c.env, signed, 'simulator')
  return c.json(result, result.replay ? 200 : 202)
})
app.post('/api/hourly', async (c) => {
  gate(c, 'operator')
  const result = await accept(c.env, scheduleEvent(Date.now()), 'schedule')
  return c.json(result, result.replay ? 200 : 202)
})
const listQuery = z.strictObject({
  status: z.enum(states).optional(),
  rule: z
    .string()
    .regex(/^[a-z0-9-]{2,40}$/)
    .optional(),
  before: z
    .string()
    .regex(/^\d{13}_[a-f0-9]{24}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(80).optional(),
})
app.get('/api/runs', async (c) => {
  const f = listQuery.parse(c.req.query())
  const clauses: string[] = [],
    params: Array<string | number> = []
  if (f.status) {
    clauses.push('r.state=?')
    params.push(f.status)
  }
  if (f.rule) {
    clauses.push('r.rule_id=?')
    params.push(f.rule)
  }
  if (f.q) {
    clauses.push(
      '(instr(lower(e.reference),lower(?))>0 OR instr(lower(e.id),lower(?))>0 OR instr(lower(r.name),lower(?))>0)',
    )
    params.push(f.q, f.q, f.q)
  }
  if (f.before) {
    clauses.push('(r.created,r.id)<(?,?)')
    params.push(Number(f.before.slice(0, 13)), f.before.slice(14))
  }
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''
  const records = await c.env.DB.prepare(`${columns + where} ORDER BY r.created DESC,r.id DESC LIMIT ?`)
    .bind(...params, f.limit + 1)
    .all<Run>()
  const runs = records.results.slice(0, f.limit),
    last = runs.at(-1)
  const next = records.results.length > f.limit && last ? `${last.created}_${last.id}` : null
  const stats =
    await c.env.DB.prepare(`SELECT COUNT(*) total,COALESCE(SUM(state='succeeded'),0) completed,
 COALESCE(SUM(state='waiting'),0) waiting,COALESCE(SUM(state='dead'),0) dead,
 (SELECT COUNT(*) FROM effects) effects FROM runs`).first()
  return c.json({ runs, stats, next })
})
app.get('/api/runs/:id', async (c) => {
  const db = c.env.DB,
    id = c.req.param('id')
  const run = await readRun(db, id)
  const [journal, decisions, attempts, failures, effects] = await db.batch([
    db.prepare('SELECT seq,label,generation,at FROM journal WHERE run_id=? ORDER BY seq').bind(id),
    db.prepare('SELECT * FROM decisions WHERE run_id=? ORDER BY generation').bind(id),
    db.prepare('SELECT * FROM attempts WHERE run_id=? ORDER BY generation,number').bind(id),
    db.prepare('SELECT * FROM failures WHERE run_id=? ORDER BY generation').bind(id),
    db.prepare('SELECT * FROM effects WHERE run_id=?').bind(id),
  ])
  return c.json({
    run,
    journal: journal?.results,
    decisions: decisions?.results,
    attempts: attempts?.results,
    failures: failures?.results,
    effect: effects?.results[0] ?? null,
  })
})
app.get('/api/runs/:id/input', async (c) => {
  const event = await c.env.DB.prepare(
    'SELECT e.object_key,e.fingerprint FROM events e JOIN runs r ON e.id=r.event_id WHERE r.id=?',
  )
    .bind(c.req.param('id'))
    .first<{ object_key: string; fingerprint: string }>()
  if (!event) throw new Fault('not_found', 404)
  const object = await c.env.INPUTS.get(event.object_key)
  if (!object) throw new Fault('unavailable', 503)
  const raw = await object.text()
  if ((await sha(raw)) !== event.fingerprint) throw new Fault('integrity_failed', 503)
  return new Response(raw, {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="input.json"',
    },
  })
})
app.post('/api/runs/:id/decision', async (c) => {
  gate(c, 'reviewer')
  const input = decision.parse(await body(c)),
    runId = c.req.param('id')
  const inserted = await c.env.DB.prepare(`INSERT INTO decisions
   SELECT id,generation,?,?,'reviewer' FROM runs WHERE id=? AND generation=? AND state='waiting'
   ON CONFLICT(run_id,generation) DO NOTHING RETURNING run_id`)
    .bind(input.decision, Date.now(), runId, input.generation)
    .first()
  if (!inserted) throw new Fault('decision_closed', 409)
  await dispatch(c.env, { runId, generation: input.generation, kind: 'signal' })
  return c.json({ recorded: input.decision }, 202)
})
app.post('/api/runs/:id/replay', async (c) => {
  gate(c, 'operator')
  const input = z.strictObject({ generation, restore: z.literal(true) }).parse(await body(c))
  const id = c.req.param('id')
  const updated =
    await c.env.DB.prepare(`UPDATE runs SET generation=generation+1,mode='ready',state='queued',updated=?
   WHERE id=? AND generation=? AND generation<10 AND state='dead' AND EXISTS(
    SELECT 1 FROM failures f WHERE f.run_id=runs.id AND f.generation=runs.generation AND f.parked IS NOT NULL
   ) RETURNING generation`)
      .bind(Date.now(), id, input.generation)
      .first<{ generation: number }>()
  if (!updated) throw new Fault('not_replayable', 409)
  await dispatch(c.env, { runId: id, generation: updated.generation, kind: 'start' })
  return c.json({ generation: updated.generation }, 202)
})
app.post('/api/recover', async (c) => {
  gate(c, 'operator')
  return c.json({ requested: await recover(c.env) })
})
app.notFound(() => err('not_found', 404))
export default {
  fetch: app.fetch,
  queue: consume,
  async scheduled(controller: ScheduledController, env: Bindings) {
    if (controller.cron === '0 * * * *')
      await accept(env, scheduleEvent(controller.scheduledTime), 'schedule')
    await recover(env)
  },
} satisfies ExportedHandler<Bindings, import('../shared/domain').Notice>
