# Automatic document folder audit

Ticket documents are owned by the existing Documents section of the ticket
dialog, reached by opening a board ticket. Reading it is side-effect free.
Creating a note, spreadsheet or upload files the item at the project's Documents
root, retaining `taskId`; it does not create an enclosing ticket folder. Existing
folders and their contents are retained. This change does not delete old folders.

Link document or folder still links existing sources without moving them.
Preparing the private-source copy warning allocates no folder, and cancelling
leaves none. Confirmed copies explicitly carry the destination ticket id at the
project root. API admission checks ticket read and project modification access;
the synchronous and queued copy implementations check the ticket's project again
under a row lock. No folder is required to infer the association.

## Other producers checked

| Path | Result |
| --- | --- |
| Ticket document listing, note creation and file upload | Removed the automatic ticket-folder provisioner. Reads do not provision spaces either. |
| Private document/folder copy confirmation | Removed folder creation before confirmation; root copies carry an explicit ticket association. |
| Archive extraction | Only ancestors of actual files are created. Directory-only and empty archives are refused before any folder write. Zero-byte files still count as files. Existing compensation removes failed extraction trees. |
| Platform skill seeds | Parent directories are created only for bundled documents, inside the same database transaction. Failure rolls them back. |
| Agent-store document installation | Parents are created only for actual install documents; failed installs remove their Documents home through `removeUnfinishedAgentInstall`. |
| Knowledge folder tool and New folder | Explicit folder creation remains available. Agent guidance forbids speculative empty trees for tickets, agents or planned work. |
| Folder sync, ordinary transfers and folder copies | Reproduce user-selected folders rather than generating a folder for each ticket or other entity. |
| Newsletter pictures settings | Looks up an existing selected folder; it does not create one. |
| My Documents, Project Documents and agent Documents homes | Canonical storage namespaces remain; provisioning them does not create child folder pages. Agent core documents remain content-backed. |

## Verification

`test:empty-document-folders` through Turbo on API runs database-free route
fixtures for empty-ticket reads, note and file writes, plus archive directory
planning. No PostgreSQL-backed test is counted as passing by that gate.

With a migrated `DATABASE_URL`, the existing API `test:ticket-documents` gate
also proves folder links, private copy cancellation and confirmed copies through
the real transfer route. Knowledge's provisioning tests retain explicit folder
kind, content and parenting rules. The worker's transfer tests cover queued
copy behavior; its target carries the same optional `taskId` as the API.

The local headless `@nessie/admin test:e2e:empty-document-folders` journey opens
the ticket dialog at desktop and phone widths, creates its first note and
spreadsheet, and verifies no folder request is made. The existing
`test:e2e:ticket-document-links` journey retains link, unlink, copy, cancel and
recovery coverage. Screenshots are written outside the checkout and attached to
the PR, never committed.
