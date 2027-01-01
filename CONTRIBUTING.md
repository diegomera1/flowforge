# Contributing to FlowForge

Start with the English or Spanish README and the architecture decision records. Open a focused branch. Describe the failing case first, then implement the smallest change that fixes it. Include a negative test and a short note on the tradeoff. Keep user-facing changes keyboard accessible, verify a narrow viewport, and use fictional fixtures.

## Local gates

Run `npm ci --ignore-scripts`, `npm run setup`, `npm run lint`, `npm test`, `npm run e2e` and `npm run drill`. The last command needs a free loopback port 6615 and takes just over two minutes. Use `npm run build` for a standalone production asset build. The CI workflow only checks the repository.

Keep lockfiles in sync. Use a separate database or local state for tests. Never run cleanup scripts against shared resources. Document any AI assistance, the code you inspected yourself, the checks you ran, and what remains unverified. Commit messages should describe an actual change. Do not publish packages, data or deployments from CI.
