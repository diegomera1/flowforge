# Verification record

Local execution on Apple silicon, macOS, Node 24.22.3, Wrangler 4.177.0 and Chrome. Recorded on 31 December 2026 in Ecuador, early 1 January 2027 UTC. All destinations are simulated. Read [the trace](../results/demo-trace.json) and [the reproduction steps](../README.md#a-five-minute-walkthrough).

## What the captured session did

| Synthetic input | Delivery scenario | Attempts | Effects | Evidence |
| --- | --- | ---: | ---: | --- |
| LAB-042 | Two 503 errors and recovery | 3 | 1 | [Delays](images/retries.png) |
| RET-1028 | Repeated event, human approval and a lost reply | 2 | 1 | [Approval](images/approval.png) and [reuse](images/reused.png) |
| SKU-776 | Outage, parking and generation two | 4 | 1 | [Failure](images/parked.png) and [recovery](images/recovered.png) |
| Hourly digest | Two local scheduled handler calls in one UTC hour | 1 | 1 | [History](images/runs.png) |

These counts come from four runs on one local instance. The reservation attempt times were 1,041 ms, 2,059 ms and 4,066 ms relative to event creation. The observed differences were 1,018 and 2,007 ms. They illustrate backoff in this recording and do not predict external latency. The local demo video condenses waiting periods and adds captions.

## Executed checks

| Check | Observed |
| --- | --- |
| Fresh archive | Installed the lockfile without package scripts, applied three migrations and seeded four workflows |
| Biome, TypeScript and Vite | Passed |
| Vitest | 6 passed, including all 15 OpenAPI operations and a queue send failure |
| Playwright | 8 engine/API and 3 browser cases passed from the checkout and from a fresh archive |
| Restart drill | The isolated Worker stopped after its first failure, waited 121 seconds, restarted, parked the interrupted execution and finished generation two with one effect |
| Dependency review | npm audit and OSV returned no known findings at check time for the 228 locked npm coordinates queried |
| Local launcher | Loopback responded, Chrome rendered four rules at 360 pixels and shutdown released the port |

The API checks include modified signatures, raced deliveries, changed data under one ID, stale approvals, unauthorized actions, rejection, fresh consent after replay, paging, CSRF and cross-origin denials. Browser checks include keyboard focus restoration, axe scans of specific screens, a narrow phone viewport, input download and recovery. Earlier checks caught an orphaned in-flight run after interruption, lost keyboard focus on modal close and premature final wording while reconciling a saved effect. All three prompted repairs.

**Limits.** The observed results cover local emulation. They do not establish identity separation for actual people, production performance, a live provider’s delivery semantics, hosted Cron schedules, a complete accessibility audit or a remote GitHub Actions run. No change was published.
