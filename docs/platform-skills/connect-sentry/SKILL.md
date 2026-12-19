---
name: connect-sentry
description: Wire Sentry crash reporting and error triage into a Nessie project board with webhook intake, project-to-epic routing, read-only Sentry MCP access, and bug-triage rules. Use when setting up Sentry or fixing broken Sentry triage.
---

# Connect Sentry to a project

Wire production errors straight from Sentry into structured, deduplicated board tickets without leaking personal tokens or flooding the board.

## 1. Inspect what is already wired

- Check existing triggers on this project for an active Sentry `Webhook` trigger (`Sentry` source), project-slug-to-epic routing, and any paused/broken trigger health.
- Check `tool_catalog` for an active project-shared Sentry connection (`Sentry-Bearer`, read-only scope) — personal OAuth tokens cannot write into shared project tickets.
- Check the target board (`ticket_board_read`) for a `Bugs` or `Sentry` epic and the intake column.

## 2. Walk the human through setup

Keep setup to concrete steps the human takes once:
1. **Webhook trigger:** Create a `Webhook` trigger scoped to this project with source **Sentry**, copy the generated webhook URL and signing secret into Sentry's internal integration/webhook settings, and map each Sentry project slug to its board epic.
2. **Read-only Sentry access:** Connect the Sentry app at project/team scope with a read-only bearer token (`Sentry-Bearer`) so the triage run can read stack traces, releases, and breadcrumbs without write privileges.
3. **Intake rules in Project `development.md`:** Record severity thresholds (for example: create immediately on new unhandled exceptions or >N affected users; link/bump existing tickets on repeats; ignore known noise fingerprints).

## 3. Operating cadence & recovery

- **Real-time (webhook):** Every incoming Sentry alert runs deduplicated triage (UUIDv5 per Sentry issue) — either creating one clean ticket with stack trace, release, and repro clues, or appending new occurrences to the existing ticket.
- **Weekly review:** Group recurring low-severity noise and propose either a root-cause fix ticket or an explicit ignore rule.
- **Recovery:** If the webhook secret expires or Sentry auth breaks, surface the exact trigger/app doorway (**Resume**, **Reauthorize**, or **Save client secret**) instead of retrying blindly.
