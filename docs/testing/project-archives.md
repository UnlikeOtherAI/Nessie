# Project archives

Projects owns archiving. In the Projects menu, an active project's three-dot
menu offers Settings and Archive project. Archive project opens the shared
HTML ConfirmDialog. Cancel leaves the project unchanged; confirmation moves
it into the collapsed Archived projects group below New project. Archived
rows remain links, use the sidebar's quiet tone, and offer Restore. Restoration
returns a project to the active list and restores its previous star preference.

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

Dashboard sources belong to the selected team and may serve several projects.
Archive retains each widget's current dataset and source presentation metadata
in the same transaction. Archived projections use those retained values even
if an active project's shared source refreshes. Dataset retention keeps every
archived widget's dataset. Restore returns widgets to the live source cache.
Refresh jobs with no active dashboard consumers skip outbound fetching and
release their claim while retaining their interval schedule.

Verification covers archive confirmation and cancellation, the collapsed list,
Restore, retained content reads, direct and nested write refusal, moves between
active and archived projects, concurrency, and retained dashboard data. Browser
checks run locally and headless at desktop and phone widths; they never run in CI.
