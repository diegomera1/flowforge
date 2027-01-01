import { useMutation } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  CircleCheck,
  Clock3,
  FileOutput,
  Hand,
  Package,
  PanelTop,
  RotateCcw,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react'
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  type Action,
  actionLabel,
  actions,
  type Mode,
  modeLabel,
  modes,
  type Rule,
  type Session,
  type State,
  stateLabel,
  topicLabel,
  topics,
} from '../shared/domain'
import { cash, copyRule, format, refresh, update } from './client'

export const triggerIcons = {
  'order.created': Package,
  'return.requested': RotateCcw,
  'stock.low': PanelTop,
  hourly: Clock3,
}
export function Badge({ state }: { state: State }) {
  return (
    <span className={`badge ${state}`}>
      {state === 'succeeded' ? <CircleCheck /> : <i />}
      {stateLabel[state]}
    </span>
  )
}
export function Fault({ error }: { error: unknown }) {
  return error ? (
    <p className="error" role="alert">
      {error instanceof Error ? error.message : 'Unexpected error'}
    </p>
  ) : null
}

export function Dialog({
  name,
  children,
  close,
  wide = false,
}: {
  name: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const d = ref.current
    d?.showModal()
    return () => d?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="between modal-header">
        <h2 id={id}>{name}</h2>
        <button type="button" className="icon" aria-label="Close panel" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function RuleEditor({
  current,
  session,
  close,
  onSaved,
}: {
  current?: Rule
  session: Session
  close: () => void
  onSaved: (id: string) => void
}) {
  const [model, setModel] = useState(
    current
      ? copyRule(current)
      : {
          name: '',
          topic: 'order.created' as Rule['topic'],
          minimum: 0,
          action: 'reserve' as Action,
          enabled: true,
          review: false,
        },
  )
  const [amount, setAmount] = useState((model.minimum / 100).toFixed(2))
  const edit = useMutation({
    mutationFn: () => {
      const fields = { ...model, minimum: cash(amount) }
      return current
        ? update<{ id: string }>(
            session,
            `rules/${current.id}`,
            { fields, version: current.version },
            'PUT',
          )
        : update<{ id: string }>(session, 'rules', fields)
    },
    onSuccess: async (result) => {
      await refresh()
      onSaved(result.id)
    },
  })
  return (
    <Dialog name={current ? 'Edit workflow' : 'Create workflow'} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          edit.mutate()
        }}
      >
        <label>
          Workflow name
          <input
            required
            minLength={3}
            maxLength={65}
            value={model.name}
            onChange={(e) => setModel({ ...model, name: e.target.value })}
          />
        </label>
        <label>
          <span className="step-title">
            <Webhook />
            1. When this happens
          </span>
          <select
            value={model.topic}
            onChange={(e) => setModel({ ...model, topic: e.target.value as Rule['topic'] })}
          >
            {topics.map((t) => (
              <option key={t} value={t}>
                {topicLabel[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          2. Minimum amount (USD)
          <input
            required
            type="number"
            min={0}
            max={999999.99}
            step=".01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          <span className="step-title">
            <FileOutput />
            3. Run this test action
          </span>
          <select
            value={model.action}
            onChange={(e) => {
              const action = e.target.value as Action
              setModel({ ...model, action, review: action === 'credit' || model.review })
            }}
          >
            {actions.map((a) => (
              <option key={a} value={a}>
                {actionLabel[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={model.review}
            disabled={model.action === 'credit'}
            onChange={(e) => setModel({ ...model, review: e.target.checked })}
          />
          Require human approval before execution
        </label>
        {model.action === 'credit' && (
          <small>Credits always require a recorded reviewer decision.</small>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={model.enabled}
            onChange={(e) => setModel({ ...model, enabled: e.target.checked })}
          />
          Active for new events
        </label>
        <p className="hint">
          Only fictional integrations are available. Earlier runs keep their original version.
        </p>
        <Fault error={edit.error} />
        <button type="submit" className="primary" disabled={edit.isPending}>
          <Check />
          {current ? 'Save version' : 'Create workflow'}
        </button>
      </form>
    </Dialog>
  )
}

export function Simulator({
  rule,
  session,
  close,
  show,
}: {
  rule: Rule
  session: Session
  close: () => void
  show: (id: string) => void
}) {
  const [eventId, setEventId] = useState(() => `evt-${crypto.randomUUID().slice(0, 12)}`)
  const [mode, setMode] = useState<Mode>('ready')
  const [amount, setAmount] = useState((Math.max(12500, rule.minimum) / 100).toFixed(2))
  const [reference, setReference] = useState(
    () => `DEMO-${crypto.randomUUID().slice(0, 5).toUpperCase()}`,
  )
  const hourly = rule.topic === 'hourly'
  const submit = useMutation({
    mutationFn: () =>
      update<{
        runs: { id: string; state: State; name: string; rule_id: string }[]
        replay: boolean
        id: string
      }>(
        session,
        hourly ? 'hourly' : 'simulate',
        hourly
          ? {}
          : {
              id: eventId,
              mode,
              amount: cash(amount),
              reference,
              topic: rule.topic,
            },
      ),
    onSuccess: refresh,
  })
  return (
    <Dialog close={close} name={hourly ? 'Trigger hourly schedule' : 'Send a test event'}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          submit.mutate()
        }}
      >
        <div className="summary-block">
          <small>Trigger · {topicLabel[rule.topic]}</small>
          <b>
            {rule.name} · v{rule.version}
          </b>
        </div>
        {!hourly ? (
          <>
            <label>
              Event ID
              <input
                required
                minLength={5}
                maxLength={80}
                value={eventId}
                onChange={(e) => setEventId(e.target.value)}
              />
            </label>
            <div className="split">
              <label>
                Reference
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <label>
                Amount (USD)
                <input
                  type="number"
                  min="0"
                  max="999999.99"
                  step=".01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
            </div>
            <label>
              Simulated destination
              <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                {modes.map((m) => (
                  <option key={m} value={m}>
                    {modeLabel[m]}
                  </option>
                ))}
              </select>
            </label>
            <small>
              The server signs and verifies this event. It will reach every active rule with this
              trigger. Reusing the same ID and payload is safe.
            </small>
          </>
        ) : (
          <p>
            Use this hour’s UTC bucket. Repeating the schedule within the hour returns the same run. The
            scheduled amount is {format(0)}.
          </p>
        )}
        <Fault error={submit.error} />
        <button disabled={submit.isPending} type="submit" className="primary">
          {submit.isPending
            ? 'Submitting…'
            : hourly
              ? 'Trigger now'
              : submit.data
                ? 'Send again'
                : 'Send event'}
          <ArrowRight />
        </button>
        {submit.data && (
          <section className="outcome stack" aria-live="polite">
            <div className="step-title">
              <ShieldCheck />
              <b>{submit.data.replay ? 'Duplicate ignored' : 'Event accepted'}</b>
            </div>
            {submit.data.runs.length === 0 && <small>No active rules matched the event.</small>}
            {submit.data.runs.map((r) => (
              <button type="button" key={r.id} className="secondary" onClick={() => show(r.id)}>
                Inspect run · {r.name}
                <ArrowRight />
              </button>
            ))}
          </section>
        )}
        {rule.review === 1 && !submit.data && (
          <div className="step-title">
            <Hand />A reviewer must authorize this action.
          </div>
        )}
      </form>
    </Dialog>
  )
}
