# Executor management verification

The detail page owns Overview, Agents, Sharing, Sessions and Activity. Sharing follows
[executor sharing](../standards/executor-sharing.md). There are no capability
review badges or review dialogs on the admin assignment path.

Run pnpm --filter @nessie/admin test:e2e:executor-detail on the worktree's
fixed ports. The real page is exercised headlessly at 1280 and 390 pixels: it
opens on Overview, with its status and what it offers in words and no raw
status or operation name on screen; on Sharing,
people can receive use/admin access, projects receive use access, the current
team has one switch, and each action applies without a confirmation dialog.
Activity, conversation links, standing ticket access — each ticket trigger's
policy that runs on a private machine with the tickets working there, or the
one ticket that holds the machine, linked to its board
([ticket-work-machine-access.md](../standards/ticket-work-machine-access.md) →
"What the screens show") — and local-model dialogs remain covered. A
project's Settings › Computers reuses the inventory table and opens the same
machine detail. Screenshots are in e2e/screenshots/executor-detail/.

The executor-manage database suite proves authorization, project-scoped runtime
use, team administrators' conditional visibility, membership removal and
revocation fences. Browser fixtures establish layout and interaction, not native
installation or signed daemon connectivity.
