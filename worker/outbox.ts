import type { Notice, Payload } from '../shared/domain'
import { type Bindings, instanceId } from './platform'

export async function dispatch(env: Bindings, message: Notice) {
  const { runId, generation, kind } = message
  const record = await env.DB.prepare(
    'SELECT state FROM dispatch WHERE run_id=? AND generation=? AND kind=?',
  )
    .bind(runId, generation, kind)
    .first<{ state: string }>()
  if (record?.state !== 'pending') return
  try {
    await (kind === 'terminal' ? env.DEAD : env.INBOX).send(message)
    await env.DB.prepare(
      "UPDATE dispatch SET state='queued',updated=? WHERE run_id=? AND generation=? AND kind=? AND state='pending'",
    )
      .bind(Date.now(), runId, generation, kind)
      .run()
  } catch {
    console.warn(JSON.stringify({ event: 'deferred', kind, runId }))
  }
}

export async function fail(env: Bindings, input: Payload, reason: string) {
  await env.DB.prepare(`INSERT INTO failures(run_id,generation,reason,recorded)
  SELECT id,generation,?,? FROM runs WHERE id=? AND generation=? AND state IN ('running','queued','waiting','approved')
  ON CONFLICT(run_id,generation) DO NOTHING`)
    .bind(reason, Date.now(), input.runId, input.generation)
    .run()
  await dispatch(env, { ...input, kind: 'terminal' })
}

async function launch(env: Bindings, msg: Notice) {
  const key = instanceId(msg)
  try {
    await env.PIPELINE.create({ id: key, params: { runId: msg.runId, generation: msg.generation } })
  } catch (error) {
    // Duplicate queue deliveries must not create another workflow.
    const existing = await env.PIPELINE.get(key)
    const status = await existing.status()
    if (status.status === 'unknown') throw error
    if (['errored', 'terminated'].includes(status.status)) await fail(env, msg, 'workflow_failed')
  }
}

export async function consume(batch: MessageBatch<Notice>, env: Bindings) {
  for (const message of batch.messages) {
    const { runId, generation, kind } = message.body
    try {
      const record = await env.DB.prepare(`SELECT d.state,r.generation current FROM dispatch d
     JOIN runs r ON r.id=d.run_id WHERE d.run_id=? AND d.generation=? AND d.kind=?`)
        .bind(runId, generation, kind)
        .first<{ state: string; current: number }>()
      if (!record || record.state === 'handled' || record.current !== generation) {
        message.ack()
        continue
      }
      if (batch.queue === 'flowforge-failed') {
        if (kind !== 'terminal') await fail(env, message.body, 'dispatch_exhausted')
        await env.DB.prepare(
          'UPDATE failures SET parked=COALESCE(parked,?) WHERE run_id=? AND generation=?',
        )
          .bind(Date.now(), runId, generation)
          .run()
      } else if (kind === 'start') {
        await launch(env, message.body)
      } else if (kind === 'signal') {
        const instance = await env.PIPELINE.get(instanceId(message.body))
        const status = await instance.status()
        if (status.status !== 'complete')
          await instance.sendEvent({ type: 'operator-decision', payload: { generation } })
      }
      await env.DB.prepare(
        "UPDATE dispatch SET state='handled',updated=? WHERE run_id=? AND generation=? AND kind=?",
      )
        .bind(Date.now(), runId, generation, kind)
        .run()
      message.ack()
    } catch {
      console.warn(JSON.stringify({ event: 'queue_retry', kind, runId, attempt: message.attempts }))
      message.retry({ delaySeconds: Math.min(60, 2 ** message.attempts) })
    }
  }
}

export async function recover(env: Bindings) {
  const now = Date.now()
  // A worker can stop after the queue acknowledged the launch. Redelivery of
  // that message is not sufficient: its workflow ID has already been used.
  // Reconcile the idempotent destination first, then park only inactive work.
  await env.DB.batch([
    env.DB.prepare(`UPDATE runs SET state='succeeded',updated=? WHERE state='running' AND updated<?
     AND EXISTS(SELECT 1 FROM effects WHERE run_id=runs.id)`).bind(now, now - 120000),
    env.DB.prepare(`INSERT INTO failures(run_id,generation,reason,recorded)
     SELECT id,generation,CASE WHEN state='waiting' THEN 'approval_timeout' ELSE 'interrupted' END,?
     FROM runs WHERE ((state IN ('running','approved') AND updated<? AND NOT EXISTS
        (SELECT 1 FROM attempts a WHERE a.run_id=runs.id AND a.generation=runs.generation AND a.started>?))
       OR (state='queued' AND updated<? AND EXISTS (SELECT 1 FROM dispatch d
         WHERE d.run_id=runs.id AND d.generation=runs.generation AND d.kind='start' AND d.state='handled'))
       OR (state='waiting' AND updated<?))
       AND NOT EXISTS (SELECT 1 FROM effects WHERE run_id=runs.id)
       ON CONFLICT(run_id,generation) DO NOTHING`).bind(
      now,
      now - 120000,
      now - 120000,
      now - 300000,
      now - 1800000,
    ),
    env.DB.prepare("UPDATE dispatch SET state='pending' WHERE state='queued' AND updated<?").bind(
      now - 300000,
    ),
  ])
  const pending = await env.DB.prepare(`SELECT run_id runId,generation,kind FROM dispatch
    WHERE state='pending' ORDER BY updated LIMIT 40`).all<Notice>()
  for (const item of pending.results) await dispatch(env, item)
  await env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(now).run()
  return pending.results.length
}
