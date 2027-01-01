# ADR 001 · Separate delivery attempts from business effects

**Accepted for the local implementation.**

## Problem

A webhook can be duplicated. A queue can redeliver. A test provider can commit an action and lose its response. A reviewer must authorize the exact credit amount and version being delivered. Independent D1, R2 and queue operations cannot share a transaction.

## Decisions

1. Authenticate the byte sequence before parsing. For the idempotency comparison, normalize the validated fields and hash them. A repeated ID with different data returns 409. Write the input to R2 with a content-addressed key first. A subsequent failure can leave an unreferenced object. Production needs a retention window and a reference reconciliation job.
2. Use a [D1 batch transaction](https://developers.cloudflare.com/d1/worker-api/d1-database/) to insert an event and materialize immutable rule inputs. A unique creation token prevents a losing concurrent delivery from fanning out to a later rule revision. The unique pair of event and rule is a second defense. SQL triggers append journal records and dispatch intent in the same database change.
3. The queue envelope contains only run ID, generation and kind. A dispatcher can send twice after a crash between enqueue and acknowledgement. Each launch uses a stable instance ID. The [workflow waits for a decision event](https://developers.cloudflare.com/workflows/build/events-and-parameters/) and rechecks the durable row. A signal alone never authorizes an action.
4. A simulated provider uses the run ID as its only effect key. A SQL trigger rejects mismatched amounts, actions, states, generations and absent approvals. An [exponential retry](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/) allows two retries after the initial attempt. A lost acknowledgement reads the existing effect. A real provider must independently enforce idempotency and expose reconciliation. No guarantee extends to irreversible external calls.
5. A failed delivery records a failure, then a message reaches the [error queue](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/). A separate consumer parks it for inspection. A manual replay must match the current failed generation and an existing parking time. It increments the generation, restores only the simulated provider and creates a new dispatch row. It cannot carry an earlier approval forward.
6. History uses a cursor over creation time and run ID. A client can search older runs without depending on a fixed-size latest window. Page membership can change when a status changes.

## Alternatives

A synchronous HTTP handler would keep the connection open during retries and human decisions. A queue alone can deliver work reliably but leaves step state, waits and retries to application code. An external orchestrator could improve portability but introduces another local runtime and monitoring system. Workflows fits the bounded state machine. D1 remains the durable source for review and reconciliation.

## Consequences

The local destination and the effect table share a failure domain. This simplifies race testing and limits the model of a remote outage. R2 writes and queue messages remain separate failure domains. The restart drill specifically checks the case where launch was acknowledged and the execution process disappeared. The app deliberately stops ambiguous work for review. Scheduled reconciliation and an operator endpoint can revisit it.

A single trusted workstation, fixed event vocabulary, short polling, fixed windows and small rule counts are assumed. There is no zero-downtime migration promise. Assess retention, data protection, rate limits, managed identities, metrics, locks and per-destination failure policy before considering a hosted service.
