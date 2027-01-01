import { expect, it, vi } from 'vitest'
import { event, rule, scenario, scheduleEvent } from '../shared/domain'
import { dispatch } from '../worker/outbox'
import type { Bindings } from '../worker/platform'
import { signature, verify } from '../worker/webhooks'

const payload = {
  id: 'order-001',
  topic: 'order.created',
  reference: 'sample',
  amount: 510,
  mode: 'ready',
}
it('rejects a credit with disabled review, floating cents and extra webhook fields', () => {
  expect(
    rule.safeParse({
      name: 'Issue credit',
      topic: 'return.requested',
      action: 'credit',
      minimum: 0,
      review: false,
      enabled: true,
    }).success,
  ).toBe(false)
  expect(event.safeParse({ ...payload, amount: 10.5 }).success).toBe(false)
  expect(event.safeParse({ ...payload, extra: true }).success).toBe(false)
})
it('derives a stable event per hourly UTC interval', () => {
  const base = Date.UTC(2027, 1, 1, 8)
  expect(scheduleEvent(base)).toEqual(scheduleEvent(base + 3599999))
  expect(scheduleEvent(base + 3600000).id).not.toBe(scheduleEvent(base).id)
})
it('accepts authentic bytes and refuses timestamps outside the window', async () => {
  const secret = crypto.randomUUID()
  const now = Date.now(),
    stamp = String(Math.floor(now / 1000))
  const data = new TextEncoder().encode(JSON.stringify(payload))
  const sig = await signature(secret, stamp, data)
  await expect(verify(secret, stamp, sig, data, now)).resolves.toEqual(payload)
  await expect(verify(secret, stamp, sig, data, now + 310000)).rejects.toThrow('invalid_signature')
  await expect(verify(secret, stamp, sig, data, now - 310000)).rejects.toThrow('invalid_signature')
  await expect(verify(secret, stamp, sig, new Uint8Array([...data, 32]), now)).rejects.toThrow(
    'invalid_signature',
  )
})
it('reconciles lost replies and deterministic availability', () => {
  expect([1, 2, 3].map((n) => scenario('flaky', n, false))).toEqual(['503', '503', 'created'])
  expect(scenario('lost_ack', 1, false)).toBe('timeout')
  expect(scenario('lost_ack', 2, true)).toBe('reused')
  expect(scenario('down', 5, false)).toBe('503')
})
it('leaves a pending record after an unavailable queue', async () => {
  const send = vi.fn().mockRejectedValueOnce(Error('Unavailable'))
  const run = vi.fn()
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => ({ state: 'pending' }), run }) }) },
    INBOX: { send },
  } as unknown as Bindings
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await dispatch(env, { kind: 'start', runId: 'fixture', generation: 1 })
    expect(send).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledOnce()
  } finally {
    warn.mockRestore()
  }
})
