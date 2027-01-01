# Operator notes

## Signed deliveries

Use `npm run demo -- warehouse-order-001` from the project root while the local studio is running. The script sends only to the fixed local webhook URL. It reads the generated key without printing it. The [OpenAPI contract](../contract/openapi.json) lists all fifteen method and path pairs.

The body is UTF-8 JSON. The key is the UTF-8 string stored in the local environment. Sign the decimal Unix second, one ASCII period, and the original body bytes using HMAC-SHA256. Send the lowercase hex output in `X-Event-Signature`, the Unix second in `X-Event-Time` and an explicit JSON content type. The server uses Web Crypto verification and a five-minute window, then parses and validates the event. Preserve exact body bytes. The request limit is 16 KiB and a valid content length is required.

```json
{
  "id": "warehouse-order-001",
  "topic": "order.created",
  "reference": "LAB-042",
  "amount": 4500,
  "mode": "flaky"
}
```

A new event returns 202. A repeat with the same validated fields returns 200 and the original run identifiers. A changed body under the same event ID returns 409. The schedule uses reserved IDs. The simulator and the signed CLI pass through the same verification and business logic. Browser mutations require a local session, the exact origin and the session CSRF token.

### State and storage

- `0001_automation.sql` defines rules, sessions, events, runs, outbox dispatches, decisions, attempts, effects, failures, and an ordered journal.
- `0002_delivery_intent.sql` installs triggers for snapshots of state changes, dispatch intent, approvals and the effect guard.
- `0003_execution_search.sql` indexes cursor windows for all runs, each rule and each status.
- `scripts/fixtures.sql` inserts four editable workflow rules. It creates no results, decisions or historical events.
- R2 contains normalized validated input. The download route checks its digest. The incoming raw wire bytes are discarded after authentication.

## When work stops

1. Inspect the reference and the generation. Check the input download, attempts and effect count. A stored effect while a response is pending is different from a confirmed workflow.
2. **Check pending work** reconciles the provider before retrying dispatch. A running task with an effect older than the observed worker heartbeat window can complete through reconciliation. Running or approved work without a recent attempt or effect can be parked after two minutes. A queued launch already acknowledged is stale after five minutes. Waiting review expires after thirty minutes. The dispatch scan visits at most 40 pending envelopes each time.
3. A failed run cannot be replayed before the failure queue acknowledges parking. Once parked, verify the failure reason. Recovery simulates a restored provider and a new generation. Stop after ten generations. A reviewer must decide again for reviewed actions.
4. For **rejected**, no effect should exist. For **skipped**, inspect the rule’s captured minimum. Edits and pauses apply to future events only.
5. For an interrupted Worker, run `npm run drill` on an unused local port 6615. The harness uses isolated files and a disposable test provider. It never targets the studio database.

## Schedule and observability

The hour boundary is UTC. Use the scheduled-handler request in the README to test it locally. A separate five-minute [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) is configured for recovery. Running the local handler is manual. No scheduler has been deployed.

The Runs view presents reference, workflow version, state, attempt count and result. The trace includes step times and generation boundaries. Failure messages emitted by application code contain internal IDs and a reason rather than event payloads or keys. Wrangler itself logs synthetic exception names during fault scenarios. Retention, alert routing, service objectives and centralized export are outside this local demo.
