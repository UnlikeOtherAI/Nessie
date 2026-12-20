---
name: connect-signals
description: Connect project-scoped bug tracking, crash reporting, server monitoring, product analytics, and live verification signals to a Nessie project without false noise. Use when setting up engineering observability or clearing Project Overview readiness gaps.
---

# Connect engineering signals to a project

Wire only the signals that genuinely help this project catch bugs, outages, and user friction — and mark irrelevant ones **Not needed** on the Project Overview card rather than connecting noise.

## 1. Audit what the project actually needs

Check connected tools (`tool_catalog`) and read Project `development.md` (`kb_search` / `kb_page_read`) before recommending connectors:
- **Bug tracking:** Native Nessie board Bug tickets, a synced board source (`Jira`, `Linear`, `Trello`, `GitHub`) in **Project Settings → Boards**, or a project-scoped issue tracker (`GitLab`, `Azure DevOps`, etc.) in **Admin → Apps**.
- **Crash reporting:** Sentry webhook triage (`connect-sentry`) or a project-scoped crash tracker (`Sentry`, `Bugsnag`, `Rollbar`, `Crashlytics`) in **Admin → Apps**.
- **Server monitoring:** Project-scoped observability apps (`Datadog`, `Grafana`, `New Relic`, `PagerDuty`, `Prometheus`, `Better Stack`) in **Admin → Apps** — not raw cloud hosting providers alone.
- **Analytics & user demand:** Project-scoped product analytics/support apps (`PostHog`, `Google Analytics`, `Mixpanel`, `Amplitude`, `Intercom`, `Zendesk`, `Freshdesk`) or linked Clients tickets (`connect-clients-to-product`).
- **Live verification:** Configure a deployment verification target in **Project Settings → Live verification** so tickets can verify against live builds.

## 2. Scope connectors cleanly and record usage in `development.md`

- Connect apps with **project scope** (or explicit project audience) and least-privilege read-only credentials so signals stay isolated to this project.
- For checks that do not apply (e.g., a CLI library with no server monitoring), let a project member click **Not needed** on the Project Overview card.
- Document which dashboards/queries the CTO should check during debugging or `promise-keeper` sweeps inside Project `development.md` (shared channel HTML `kb_draft_write` + human `kb_publish_request`).
