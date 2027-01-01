# Security policy for FlowForge

This repository is intended for source review and isolated demonstrations. Run it on loopback. Never expose the demo server or its sample accounts to the internet. Use only local, synthetic fixtures. Do not paste credentials or real records into issues, logs, screenshots or pull requests. Keep local settings and generated data out of Git.

## Trust boundary

The studio runs on loopback only. Anyone with access to this demo can switch roles. Enforce real OIDC identities and organization membership before any multi-user use. Never forward the local port. Only signed webhook bytes under a fresh timestamp enter the external route. Sessions are opaque, CSRF-protected, same-site cookies. The simulator can sign test events, so it must never be exposed. Restrict destinations to the test provider, keep the generated .dev.vars file local and use only synthetic order references.

## Reporting

Report concerns privately to the repository owner through an established private channel. If GitHub private vulnerability reporting is available, use it. Include the affected commit, expected and observed behavior, and a minimal synthetic regression case. Do not test anyone else’s service. If credentials are ever disclosed, notify their owner privately and arrange revocation before any cleanup.

Only the current development branch is maintained. Review security advisories and rerun negative cases before any release.
