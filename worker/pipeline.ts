import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { type Payload, scenario } from '../shared/domain'
import { fail } from './outbox'
import { type Bindings, readRun } from './platform'

export class Pipeline extends WorkflowEntrypoint<Bindings, Payload> {
  override async run(event: WorkflowEvent<Payload>, step: WorkflowStep) {
    const input = event.payload
    const runId = input.runId,
      generation = input.generation
    const start = await step.do('Load immutable rule version', async () => {
      const current = await readRun(this.env.DB, runId)
      if (
        current.generation !== generation ||
        !['queued', 'waiting', 'approved', 'running'].includes(current.state)
      )
        return null
      return { review: !!current.review }
    })
    if (!start) return { outcome: 'superseded' }
    if (start.review) {
      const needsSignal = await step.do('Record the approval gate', async () => {
        await this.env.DB.prepare(
          "UPDATE runs SET state='waiting',updated=? WHERE id=? AND generation=? AND state='queued'",
        )
          .bind(Date.now(), runId, generation)
          .run()
        const decided = await this.env.DB.prepare(
          'SELECT decision FROM decisions WHERE run_id=? AND generation=?',
        )
          .bind(runId, generation)
          .first()
        return !decided
      })
      if (needsSignal) {
        try {
          await step.waitForEvent('Pause for a human decision', {
            type: 'operator-decision',
            timeout: '30 minutes',
          })
        } catch {
          await step.do('Record decision timeout', async () => {
            await fail(this.env, input, 'approval_timeout')
          })
          return { outcome: 'timed_out' }
        }
      }
    }

    const permitted = await step.do('Check authorization for this generation', async () => {
      const updated = await this.env.DB.prepare(`UPDATE runs SET state='running',updated=?
        WHERE id=? AND generation=? AND state IN ('queued','approved','running')
        AND (review=0 OR EXISTS(SELECT 1 FROM decisions d WHERE d.run_id=runs.id
         AND d.generation=runs.generation AND d.decision='approved')) RETURNING id`)
        .bind(Date.now(), runId, generation)
        .first()
      return Boolean(updated)
    })
    if (!permitted) return { outcome: 'not_approved' }

    try {
      await step.do(
        'Deliver to the idempotent test provider',
        {
          retries: { limit: 2, delay: '1 second', backoff: 'exponential' },
          timeout: '8 seconds',
        },
        async ({ attempt }) => {
          const current = await readRun(this.env.DB, runId)
          if (current.state !== 'running' || current.generation !== generation)
            throw new NonRetryableError('superseded')
          const outcome = scenario(current.mode, attempt, current.effects > 0)
          const time = Date.now()
          const actions: D1PreparedStatement[] = []
          if (outcome === 'created' || outcome === 'timeout') {
            actions.push(
              this.env.DB.prepare(`INSERT INTO effects VALUES (?,?,?,?,?,?)
          ON CONFLICT(run_id) DO NOTHING`).bind(
                runId,
                current.action,
                current.reference,
                current.amount,
                time,
                generation,
              ),
            )
          }
          actions.push(
            this.env.DB.prepare(`INSERT INTO attempts VALUES (?,?,?,?,?)
        ON CONFLICT(run_id,generation,number) DO NOTHING`).bind(
              runId,
              generation,
              attempt,
              outcome,
              time,
            ),
          )
          await this.env.DB.batch(actions)
          if (outcome === 'timeout') throw new Error('simulated_response_lost')
          if (outcome === '503') throw new Error('simulated_service_unavailable')
          return outcome
        },
      )
    } catch {
      await step.do('Park exhausted delivery', async () => {
        await fail(this.env, input, 'delivery_exhausted')
      })
      return { outcome: 'exhausted' }
    }
    await step.do('Reconcile effect and finish', async () => {
      const changed = await this.env.DB.prepare(`UPDATE runs SET state='succeeded',updated=?
       WHERE id=? AND generation=? AND state IN ('running','succeeded')
        AND EXISTS(SELECT 1 FROM effects WHERE run_id=runs.id) RETURNING id`)
        .bind(Date.now(), runId, generation)
        .first()
      if (!changed) throw new NonRetryableError('missing_effect')
    })
    return { outcome: 'succeeded' }
  }
}
