import { z } from 'zod'
export const topics = ['order.created', 'return.requested', 'stock.low', 'hourly'] as const
export const actions = ['reserve', 'credit', 'reorder', 'notify'] as const
export const modes = ['ready', 'flaky', 'lost_ack', 'down'] as const
export const states = [
  'queued',
  'waiting',
  'approved',
  'rejected',
  'running',
  'succeeded',
  'dead',
  'skipped',
] as const
export const topicLabel = {
  'order.created': 'Order created',
  'return.requested': 'Return requested',
  'stock.low': 'Low inventory',
  hourly: 'Hourly schedule',
}
export const actionLabel = {
  reserve: 'Reserve inventory',
  credit: 'Issue demo credit',
  reorder: 'Create restock request',
  notify: 'Send test notification',
}
export const modeLabel = {
  ready: 'Normal response',
  flaky: 'Two errors, then success',
  lost_ack: 'Reply lost after saving',
  down: 'Service unavailable',
}
export const stateLabel = {
  queued: 'Queued',
  waiting: 'Needs approval',
  approved: 'Approved',
  rejected: 'Rejected',
  running: 'Running',
  succeeded: 'Succeeded',
  dead: 'Dead letter',
  skipped: 'Skipped',
}
const amount = z.number().int().min(0).max(99999999)
export const rule = z
  .strictObject({
    name: z.string().trim().min(3).max(65),
    topic: z.enum(topics),
    action: z.enum(actions),
    minimum: amount,
    review: z.boolean(),
    enabled: z.boolean(),
  })
  .refine((v) => v.action !== 'credit' || v.review, { message: 'Credit requires a reviewer' })
export const event = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{5,80}$/),
  topic: z.enum(topics),
  reference: z.string().trim().min(2).max(80),
  amount,
  mode: z.enum(modes),
})
export type EventData = z.infer<typeof event>
export type Action = (typeof actions)[number]
export type Mode = (typeof modes)[number]
export type State = (typeof states)[number]
export type Role = 'operator' | 'reviewer'
export type Session = { role: Role; csrf: string }
export type Rule = Omit<z.infer<typeof rule>, 'review' | 'enabled'> & {
  id: string
  version: number
  enabled: number
  review: number
  updated: number
}
export type Run = {
  id: string
  generation: number
  event_id: string
  rule_id: string
  version: number
  name: string
  action: Action
  minimum: number
  review: number
  mode: Mode
  state: State
  created: number
  updated: number
  reference: string
  amount: number
  topic: EventData['topic']
  source: string
  attempts: number
  effects: number
  failure?: string | null
}
export type Detail = {
  run: Run
  journal: { seq: number; generation: number; label: string; at: number }[]
  decisions: { generation: number; decision: string; decided: number; reviewer: Role }[]
  attempts: { generation: number; number: number; result: string; started: number }[]
  failures: {
    generation: number
    reason: string
    recorded: number
    parked: number | null
    replayed: number | null
  }[]
  effect: {
    action: Action
    amount: number
    reference: string
    generation: number
    created: number
  } | null
}
export type Notice = { runId: string; generation: number; kind: 'start' | 'signal' | 'terminal' }
export type Payload = { runId: string; generation: number }
export function scenario(mode: Mode, attempt: number, recorded: boolean) {
  if (recorded) return 'reused'
  if (mode === 'down' || (mode === 'flaky' && attempt <= 2)) return '503'
  return mode === 'lost_ack' ? 'timeout' : 'created'
}
export function scheduleEvent(timestamp: number): EventData {
  const hour = Math.floor(timestamp / 3600000)
  return {
    id: `hourly-${hour}`,
    reference: `UTC interval ${hour}`,
    amount: 0,
    topic: 'hourly',
    mode: 'ready',
  }
}
