# Optional Nessie Engineering Capabilities

Load this reference only when the developer asks what tools or integrations Nessie supports, or when a concrete blocker requires setting one up.

- **Paired Nessie Computers:** Local machines with repo checkouts, local MCPs, and Claude Code / Codex coding sessions.
- **T3 Code Environments:** Hosted or local coding-agent worktrees with model/effort selection configured in **Dev → Model Preferences** (including multi-seat `Review` rows).
- **Per-Agent Skill Selection:** Enable or disable individual published skills per agent on **Agent → Skills** (platform defaults live in **Admin → Advanced → Skills**).
- **Verification & Preview:** Headless Playwright, local simulators, and **Project Settings → Verification** for live deployment checks.
- **Signal Connectors:** Sentry issue webhooks (`connect-sentry`), issue trackers/boards, monitoring/analytics apps (`connect-signals`), and Clients ticket links (`connect-clients-to-product`).
- **Automations:** Event-driven `ticket_changed` triggers, webhooks, and scheduled triggers in **Admin → Automations → Schedules and triggers** (or `schedule_task` on interactive turns when granted).
