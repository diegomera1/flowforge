# FlowForge

**In development · Verified locally on synthetic data · No external provider**

[Watch the local demo · 59 s](docs/demo.mp4) · [English captions](docs/demo.en.vtt) · [Subtítulos en español](docs/demo.es.vtt)

[Español](README.es.md) · [API contract](contract/openapi.json) · [Test evidence](docs/evidence.md) · [Decision records](docs/adr/001-delivery.md) · [Study guide](docs/study.md)

A warehouse may receive an order webhook twice or lose a reply after reserving stock. A blanket retry risks double reservation. A blanket refusal leaves valid work unfinished. FlowForge lets an operator trace one event across each attempt, request review for sensitive actions and recover failures without changing the effect key.

![FlowForge rule editor with the signed event, minimum order value and test destination](docs/images/studio.png)

## Run on loopback

Use Node 24.22.3 and npm 11. No cloud login, Docker or payment account is needed. The first step downloads public packages.

```sh
npm ci --ignore-scripts
npm run setup
npm run build
npm run dev
```

Open [the studio](http://127.0.0.1:6215/). Stop the process with Control+C. Setup generates a random signing key under `.dev.vars` and applies three local migrations and four rules. The persistent demo lives in `.local/state`. Repeating setup preserves edited rules. The repository contains no recorded user data or access keys.

## A five-minute walkthrough

1. In a second terminal, run `npm run demo -- order-proof-1` twice. Inspect the same returned ID. The simulated warehouse replies 503 twice. The third attempt creates one inventory effect. Repeating the delivery cannot create a second run.
2. Choose **Review customer credit** and **Send test event**. Select **Reply lost after saving**. Click **Send event** and **Send again**. Inspect the original run. There are zero attempts until the reviewer acts.
3. Switch to the reviewer inside the inspector, check the stored inputs and approve. The first write commits, then the simulator loses the response. The second attempt reads the saved effect. The trace shows one effect and two attempts.
4. Switch back to the operator. For **Replenish stock**, use **Service unavailable**. After three attempts open **Dead letters**, inspect the failure and choose **Restore provider and replay** once parking completes. Recovery changes the generation. A reviewed action needs another decision.
5. Choose the hourly digest and run it twice during one UTC hour. The second trigger returns the same event. For the actual local scheduled handler, run `curl 'http://127.0.0.1:6215/cdn-cgi/local/scheduled?cron=0+*+*+*+*'`. Local Wrangler does not autonomously run these schedules.

The builder accepts an allowlisted trigger, a minimum value in USD, one simulated action and an optional review gate. Credits always require a reviewer. The simulator fans out to all enabled rules matching the trigger. A status conflict preserves the old version. Search all runs by reference, workflow, event or status.

## Engineering walkthrough

![Retry without repeating the effect](docs/decision.en.svg)

Follow LAB-042 through two temporary service failures and one successful attempt. Separate the identity of the delivery from the key of the business effect. A replay cannot authorize a sensitive action on its own.

[Reproduce the checks](docs/evidence.md) · [Study guide](docs/study.md) · [AI assistance](docs/AI-ASSISTANCE.md)

## Architecture

```mermaid
flowchart LR
  UI[React and TypeScript] --> API[Hono Worker]
  Hook[Signed webhook] --> API
  Cron[Hourly and recovery schedules] --> API
  API --> R2[(R2 normalized inputs)]
  API --> DB[(D1 snapshots and dispatch outbox)]
  DB --> Relay[Dispatcher]
  Relay --> Q[Delivery queue]
  Q --> W[Workflows]
  W -->|request a decision| DB
  API -->|record approval| DB
  W --> Provider[Idempotent simulated provider]
  Provider --> DB
  W --> DLQ[Error queue]
  Q -->|after consumer failures| DLQ
  DLQ -->|mark parked| DB
```

Hono, Cloudflare Workers, D1, R2, Queues, Workflows and Cron Triggers run through Wrangler locally. React, TanStack Query, Vite, Tailwind CSS and IBM Plex implement the studio. The worker accepts only localhost traffic. The two roles are demo identities, with authorization checks enforced in the API and in the database for effects. The role switcher deliberately does not prove a user’s identity.

## Verify

```sh
npx playwright install chromium
npm run lint
npm run build
npm test
npm run e2e
npm run drill
npm audit
```

The isolated browser suite starts port 6415. The restart drill uses 6615. The tests deliberately generate simulated unavailable-service and lost-reply errors, visible in Wrangler logs. Check the final test status and trace. The drill stops an isolated Worker after its first failed attempt, waits 121 real seconds, restarts and checks reconciliation and replay. Run setup first.

See the [signed event format](docs/operations.md), [captured trace](results/demo-trace.json), [review screen](docs/images/approval.png), [recovery history](docs/images/recovered.png) and [mobile view](docs/images/mobile.png).

## Boundaries and cost

All destinations run locally as a D1-backed provider. No emails, refunds, third-party HTTP calls or paid services occur. The local execution used no paid Cloudflare resources. A hosted version would require independent identities, tenant isolation, managed secrets, reconciliation with a provider supporting idempotency, retention policies and a deployment review. Check [Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/), [Queues](https://developers.cloudflare.com/queues/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [R2](https://developers.cloudflare.com/r2/pricing/) together before estimating a workload.

Original source uses [MIT](LICENSE) to allow review and reuse. Libraries, fonts and icons retain their own licenses. Read [security limits](SECURITY.md), [contribution instructions](CONTRIBUTING.md) and [AI assistance](docs/AI-ASSISTANCE.md). No release is published.
