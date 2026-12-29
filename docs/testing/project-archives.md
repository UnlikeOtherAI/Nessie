# Project archives

In Projects, project members and organisation administrators can choose
Archive project beside Settings. The shared HTML ConfirmDialog lets them
cancel or move the project into the collapsed Archived projects group below
New project. Archived rows remain links. Restore returns a project to the
active list with its previous star preference.

Web, iOS and Android read `viewerCanManageArchive` from the selected team's
project list. This covers explicit members, members of the mirrored team and
organisation administrators. Readers of a public project retain Settings on
active rows and see no action menu on archived rows. An absent flag grants
neither action. `viewerCanWrite` stays false for every archived project.

The project directory and the single-project read used by live updates
carry both flags on full records too. After an archive or restore, the
web client applies the confirmed state to the existing menu row before
refreshing dependent reads. A failed list refresh must leave the new state
visible. Reproduce this with `?directory=unavailable` in the archive fixture.

Archiving never changes the selected-team boundary, project visibility or
membership. Existing boards, tickets, conversations, documents and dashboards
remain readable under their existing access rules. Ordinary edits and new
content are refused for everyone, including organisation owners, agents and
background jobs. Archive and restore use the existing project membership or
organisation administrator entitlement. Security membership reconciliation
continues; archiving must not preserve revoked access.

`Project.archivedAt` records the state. Shared project and document write
permissions consult it. PostgreSQL triggers also guard project content on both
sides of an update, preventing a move out of an archive or into one. They lock
the owning project against archive/restore so a concurrent write cannot commit
after archiving has completed. Restoring changes no content and deletes nothing.
The task guard runs after the existing default-board ownership lock, avoiding
shared-to-exclusive lock upgrades during concurrent ticket creation. Archiving
also prepares the canonical Documents folder before freezing the project, so its
first Docs visit remains a read.

Dashboard sources belong to the selected team and may serve several projects.
Archive retains each widget's current dataset and source presentation metadata
in the same transaction. Archived projections use those retained values even
if an active project's shared source refreshes. Dataset retention keeps every
archived widget's dataset and original bytes. Source locks serialize archive
capture with refresh publication; freshness is evaluated at the archive time.
Restore returns widgets to the live source cache.
Refresh jobs whose existing consumers all belong to archived projects skip outbound fetching and
release their claim while retaining their interval schedule.

Verification covers public readers without either action, archive confirmation and cancellation, the collapsed list,
Restore, retained content reads, direct and nested write refusal, moves between
active and archived projects, concurrency, and retained dashboard data. Browser
checks run locally and headless at desktop and phone widths; they never run in CI.

Export an isolated migrated `DATABASE_URL`, `TZ=UTC` and `PROJECT_ARCHIVE_PSQL`
(the local psql executable), then run `pnpm exec turbo run test:project-archives
--filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker
--filter=@nessie/admin --concurrency=2`. The migration test uses its own schema;
the API test uses isolated product rows and the real archive/restore routes.

Start this worktree's admin dev server, export its `NESSIE_ADMIN_PORT` and run
`pnpm --filter @nessie/admin test:e2e:project-archives`. Set `CHROMIUM_PATH` when
using an installed Chromium browser and `PROJECT_ARCHIVE_EVIDENCE_DIR` to an
artifact directory outside the checkout. This journey mounts the real Projects
sidebar, shared dialog, project board, ticket dialog, Docs and dashboards with
isolated transport; it covers
cancellation, archive, restore, both failed actions and retry, and opening an
existing document and ticket read-only, and frozen populated and empty
dashboards at 1280 and 390 pixels. Also run the existing
`test:ticket-grouping` gate for `@nessie/team-admin`, `test:dashboard-authority`
for `@nessie/worker`, and dashboard package tests through Turbo against the
isolated migrated database.
