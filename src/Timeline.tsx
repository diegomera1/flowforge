import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, Clock3, Download, Inbox, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import {
  actionLabel,
  type Detail,
  modeLabel,
  type Run,
  type Session,
  topicLabel,
} from '../shared/domain'
import { api, date, format, refresh, update } from './client'
import { Badge, Dialog, Fault } from './Parts'

const steps: Record<string, string> = {
  queued: 'Queued for delivery',
  running: 'Executing workflow',
  skipped: 'Below minimum · no action',
  waiting: 'Waiting for a reviewer',
  approved: 'Human approval recorded',
  rejected: 'Rejected by a reviewer',
  succeeded: 'Effect confirmed',
  dead: 'Moved to dead letters',
}
function label(key: string) {
  if (steps[key]) return steps[key]
  const [, attempt, result] = key.split('.')
  const labels: Record<string, string> = {
    '503': '503 unavailable',
    timeout: 'Response lost after save',
    created: 'Effect created',
    reused: 'Existing effect reused',
  }
  return `Attempt ${attempt} · ${labels[result ?? ''] ?? result}`
}

export function RunList({ rows, inspect }: { rows: Run[]; inspect: (arg: string) => void }) {
  if (!rows.length)
    return (
      <div className="empty">
        <Inbox />
        <b>No executions here yet</b>
        <span>Runs appear when an active workflow receives an event.</span>
      </div>
    )
  return (
    <div className="run-list">
      <div className="result grid-labels">
        <span>Reference</span>
        <span>Workflow</span>
        <span>Started</span>
        <span>Attempts</span>
        <span>Status</span>
        <span />
      </div>
      {rows.map((r) => (
        <button type="button" key={r.id} className="result" onClick={() => inspect(r.id)}>
          <span className="cell">
            <b>{r.reference}</b>
            <small>{r.id.slice(0, 9)}</small>
          </span>
          <span className="cell">
            {r.name}
            <small>
              {topicLabel[r.topic]} · v{r.version}
            </small>
          </span>
          <time dateTime={new Date(r.created).toISOString()}>{date(r.created)}</time>
          <span className="tries">{r.attempts}</span>
          <Badge state={r.state} />
          <ArrowRight />
        </button>
      ))}
    </div>
  )
}

export function Timeline({
  id,
  session,
  close,
  switchRole,
}: {
  id: string
  session: Session
  close: () => void
  switchRole: () => void
}) {
  const [confirmation, setConfirmation] = useState<number | null>(null)
  const [signal, setSignal] = useState('')
  const info = useQuery({
    queryKey: ['run', id],
    queryFn: ({ signal }) => api<Detail>(`runs/${id}`, { signal }),
    refetchInterval: (q) =>
      ['succeeded', 'skipped', 'rejected'].includes(q.state.data?.run.state ?? '') ? false : 1000,
    staleTime: 0,
  })
  const confirmed = confirmation !== null && confirmation === info.data?.run.generation
  const request = useMutation({
    mutationFn: (choice: 'replay' | 'approved' | 'rejected') => {
      const generation = info.data?.run.generation
      return choice === 'replay'
        ? update(session, `runs/${id}/replay`, { generation, restore: true })
        : update(session, `runs/${id}/decision`, { generation, confirmed, decision: choice })
    },
    onSuccess: async (_, value) => {
      setSignal(
        value === 'replay'
          ? 'Recovery queued'
          : value === 'approved'
            ? 'Approved by reviewer'
            : 'Rejected by reviewer',
      )
      setConfirmation(null)
      await refresh()
    },
    onError: async () => {
      setConfirmation(null)
      await refresh()
    },
  })
  const data = info.data
  const run = data?.run
  const parked = data?.failures.find((f) => f.generation === run?.generation)?.parked
  return (
    <Dialog close={close} name="Run inspector" wide>
      <div className="stack">
        <Fault error={info.error || request.error} />
        {info.isPending && <p role="status">Reading workflow…</p>}
        {run && data && (
          <>
            <div className="between">
              <h3>{run.name}</h3>
              <Badge state={run.state} />
            </div>
            <div className="meta">
              {run.event_id} · rule v{run.version} · generation {run.generation}
            </div>
            <div className="data-box">
              <span>
                Input<b>{run.reference}</b>
              </span>
              <span>
                Amount<b>{format(run.amount)}</b>
              </span>
              <span>
                Target<b>{actionLabel[run.action]}</b>
              </span>
              <span>
                Provider<b>{modeLabel[run.mode]}</b>
              </span>
            </div>
            <div className="between pill-row">
              <a href={`/api/runs/${id}/input`} download="input.json">
                <Download />
                Event JSON
              </a>
              <b>
                {run.attempts} {run.attempts === 1 ? 'attempt' : 'attempts'} · {run.effects}{' '}
                {run.effects === 1 ? 'effect' : 'effects'}
              </b>
            </div>
            {signal && (
              <p className="hint" role="status">
                {signal}
              </p>
            )}
            {run.state === 'waiting' && (
              <section className="gate stack">
                <h4>
                  <ShieldCheck />
                  Human decision required
                </h4>
                {session.role !== 'reviewer' ? (
                  <>
                    <p>Delivery is paused. Inspect the frozen inputs with the reviewer account.</p>
                    <button type="button" className="secondary" onClick={switchRole}>
                      Switch to reviewer
                    </button>
                  </>
                ) : (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmation(e.target.checked ? run.generation : null)}
                      />
                      I reviewed this exact rule version, amount and generation.
                    </label>
                    <div className="between">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => request.mutate('rejected')}
                        disabled={!confirmed || request.isPending}
                      >
                        <X />
                        Reject
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => request.mutate('approved')}
                        disabled={!confirmed || request.isPending}
                      >
                        <Check />
                        Approve action
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}
            {run.state === 'dead' && (
              <section className="gate failure stack">
                <h4>
                  <RotateCcw />
                  Delivery stopped
                </h4>
                <p>
                  {run.failure?.replaceAll('_', ' ')} ·{' '}
                  {parked ? 'Parked in the error queue' : 'Waiting for the error queue'}
                </p>
                <small>
                  Recovery simulates a healthy provider. It keeps the same effect ID and requires fresh
                  approval for sensitive actions.
                </small>
                {session.role === 'operator' ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={!parked || run.generation >= 10 || request.isPending}
                    onClick={() => request.mutate('replay')}
                  >
                    Restore provider and replay
                  </button>
                ) : (
                  <button type="button" className="secondary" onClick={switchRole}>
                    Switch to operator
                  </button>
                )}
              </section>
            )}
            <div className="timeline">
              <h4>
                <Clock3 />
                Execution timeline
              </h4>
              {data.journal.map((event, i) => (
                <div key={event.seq} className={`log ${event.label.split('.')[0]}`}>
                  <i />
                  <div>
                    <b>{label(event.label)}</b>
                    <small>
                      {date(event.at)} · generation {event.generation}
                    </small>
                  </div>
                  <span>
                    {i > 0
                      ? `+${((event.at - (data.journal[i - 1]?.at ?? event.at)) / 1000).toFixed(2)}s`
                      : 'Start'}
                  </span>
                </div>
              ))}
            </div>
            {data.effect && (
              <div className={run.state === 'succeeded' ? 'effect' : 'effect provisional'}>
                {run.state === 'succeeded' ? <Check /> : <Clock3 />}
                <span>
                  {run.state === 'succeeded' ? 'Recorded once' : 'Saved · Awaiting confirmation'} ·{' '}
                  {actionLabel[data.effect.action]}
                  <small>
                    Simulated provider · {format(data.effect.amount)} · generation{' '}
                    {data.effect.generation}
                  </small>
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
