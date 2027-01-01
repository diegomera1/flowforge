import { QueryClient } from '@tanstack/react-query'
import type { Rule, Session } from '../shared/domain'

export const cache = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 2000, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})
const reasons: Record<string, string> = {
  invalid_input: 'Check the amount, event ID and required fields.',
  duplicate_name: 'Use a different workflow name.',
  decision_closed: 'This decision was already taken or has expired.',
  revision_conflict: 'A newer version is available. Refresh and review the change.',
  not_replayable: 'Only a parked dead letter can be replayed. Refresh and try again.',
  event_id_reused: 'That event ID is bound to a different payload.',
  invalid_csrf: 'The session changed. Reload before retrying.',
  session_required: 'Your session expired. Reload the studio.',
  operator_required: 'An operator must perform this action.',
  reviewer_required: 'A reviewer must confirm the decision.',
}
export async function api<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
    ...opts,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data)
    throw Error(reasons[data?.error] ?? 'The local service is unavailable. Retry this operation.')
  return data
}
export function update<T>(session: Session, path: string, data: object, method = 'POST') {
  return api<T>(path, {
    method,
    headers: { 'X-CSRF-Token': session.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}
export async function refresh() {
  await cache.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
}
export function format(cents: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)
}
export function date(value: number) {
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })
}
export function cash(raw: string) {
  const [d, c = ''] = raw.split('.')
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(raw))
    throw Error('Use a positive dollar amount with up to two decimals.')
  return Number(d) * 100 + Number(c.padEnd(2, '0'))
}
export function copyRule(r: Rule) {
  return {
    name: r.name,
    topic: r.topic,
    minimum: r.minimum,
    action: r.action,
    enabled: !!r.enabled,
    review: !!r.review,
  }
}
