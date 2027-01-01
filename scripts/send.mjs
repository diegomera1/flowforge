// Local test client. It accepts no arbitrary URL and never prints the secret.
import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

const secret = /^WEBHOOK_SECRET=(.+)$/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1]?.trim()
if (!secret) throw Error('Run npm run setup first')
const event = {
  id: process.argv[2] ?? `sample-${randomUUID()}`,
  topic: 'order.created',
  reference: 'LAB-042',
  amount: 4500,
  mode: 'flaky',
}
const payload = JSON.stringify(event)
const now = String(Math.floor(Date.now() / 1000))
const signature = createHmac('sha256', secret).update(`${now}.${payload}`).digest('hex')
const result = await fetch('http://127.0.0.1:6215/api/webhooks/demo', {
  method: 'POST',
  body: payload,
  headers: {
    'Content-Type': 'application/json',
    'X-Event-Time': now,
    'X-Event-Signature': signature,
  },
})
console.log(result.status, await result.json())
if (!result.ok) process.exitCode = 1
