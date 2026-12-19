---
name: connect-signals
description: Audit and connect external engineering signal sources (monitoring, analytics, CI, helpdesks, issue trackers) for whatever stack this company uses, wiring webhooks or schedules without hardcoding tools.
---

# Connect monitoring, analytics, and operational signals

Every company runs a different stack. Never assume specific vendors — inspect what this team already connected and wire only the signals that drive real engineering decisions.

## 1. Inventory what this team actually has

- Call `tool_catalog` and check existing project triggers, board sources (`ticket_board_read`), and Project `development.md`.
- Map coverage across five software-quality categories:
  1. **Bug & issue tracking:** Native Nessie board, Linear, Jira, GitHub/GitLab/Forgejo Issues, Azure DevOps, ClickUp, or Asana.
  2. **Crash & error reporting:** Sentry (load `connect-sentry` for detailed wiring) or equivalent error tracker.
  3. **Server, infra & uptime monitoring:** Datadog, Grafana, New Relic, PagerDuty, Cloudflare, AWS, Google Cloud, Azure, or webhook alerts.
  4. **Product analytics & customer feedback:** PostHog, Google Analytics, Intercom, Zendesk, Freshdesk, DeepCRM, HubSpot, or Clients.
  5. **Build, CI & live verification:** Paired Nessie Computers, Git host CI, Builderella, and the project's live verification target.

## 2. Choose the right cadence per signal

- **Real-time webhooks:** Production crashes, P1/uptime outages, CI breakages on main, security alerts → deduplicate and route to the Bugs/Ops epic immediately.
- **Daily sweep (lightweight):** Failed scheduled runs, stuck PRs/merge queue items, error-rate spikes, or slow-query regressions → one concise morning digest or ticket bump if actionable; silence if clean.
- **Weekly synthesis:** Product analytics funnels, customer demand trends, latency/cost drift, and dependency/security updates → one prioritized shortlist for human triage.

## 3. Record wiring in Project `development.md`

Document only active connections, their cadence, who owns each threshold, and any signal category the team explicitly marked **Not needed** so nobody re-pitches it. Remind the human that adding a new connector pauses confirmed standing machine access until re-confirmed.
