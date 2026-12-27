# History reads

What changed on one ticket or one document, and who changed it, newest first.
There are two reads and no shared event log: each is read from the journal its
owner already keeps, through that owner's own contract, and each states what it
can answer and for how long.

| | Ticket | Document |
| --- | --- | --- |
| Home | the **Activity** tab of the ticket dialog | **Activity** under the document's text |
| Doorways | `GET /api/v1/tasks/:taskId/activity`; the agent tool `ticket_activity` | `GET /api/v1/knowledge/pages/:pageId/activity`; the agent tool `kb_page_activity` |
| Chat timeline | `?timeline=1` interleaves work milestones and current listable comment text with changes under one newest-first cursor. The default read omits both. | Unchanged |
| Journal | `TaskEvent` (`packages/team-admin/src/ticket-history*.ts`) | saved versions plus the Documents change journal (`packages/knowledge/src/page-history.ts`, `change-journal.ts`) |
| Contract | `TicketActivityPage` in `packages/schemas/src/activity-reads.ts` | `DocumentActivityPage`, same file |
| How long | as long as the ticket exists | versions and creation as long as the document exists; renames, moves, archive, restore and publish for `FOLDER_SYNC_RETENTION_DAYS.journal` (31) days |

The browser draws both with one component, `ActivityGroup`
(`admin/src/components/shared/activity/`); a second implementation is a defect.

## What each read can answer

- **Ticket:** created, moved between columns, status, priority, type, epic,
  assigned or unassigned, labels, description edited, comment added, edited or
  deleted (never its text), file added or removed, checklist or evals updated, due date
  changed. Not agent work, a run's lifecycle or a coding session: those keep
  their own readers.
- **Document:** created, a version saved (with its number and the author's
  change note), renamed, moved, archived, restored, published. Not the text:
  `kb_page_read` and `kb_page_diff` read that.

A save is read from its version, never from the journal's `version_created`
row, because an autosave that collapsed leaves a row naming a version that no
longer exists.

## Rules

1. **The thing is admitted first.** A missing, unreadable, deleted or another
   team's ticket or page answers as missing, before a journal row is read.
   The ticket uses `findAccessibleTask`; the page uses the version list's own
   gate (route) or `openReadablePage` (agent). The selected team is the data
   boundary for the organisation owner too.
2. **A reader sees only events about things they may read now.** A change that
   names a column, label, type, epic, file, comment or person resolves that name
   under the reader's current authority. A document version the reader's
   disclosure viewer may not read is left out in the query.
3. **Admission comes before any limit.** Hidden rows are excluded or tested
   before `limit` is applied, take no slot, move no cursor and are never
   counted. There is no total.
4. **A forgotten or unreadable link stops the history.** The first change
   (newest first) whose name is gone or is not the reader's ends the page with
   `end: 'unavailable'`; it and everything older are withheld, and the reader is
   not told which of the two it was. A list with a hole in it reads as complete.
5. **Retention and truncation are reported.** `more` and `next` promise a
   further page; `end` is `page`, `history` or `unavailable`; `retention` is
   `with_thing` or `since: <date>`. The date follows from the clock alone, so
   saying it discloses nothing. An agent's answer ends with a line that says
   the same in words (`activityEndText`), and a model must not turn a withheld
   or windowed history into "nothing happened before".
6. **Cursors are ours.** A cursor this read did not return is refused
   (`CURSOR_INVALID`), never guessed at.

## Agents and the consumed-source sink

Both tools are run-facing reads (see [disclosure boundaries](disclosure-boundaries.md)).

- `ticket_activity` stamps the ticket's project before any journal row is read,
  and every other project a returned change names, so a reply repeating a column
  name from another project is a read of that project. A hidden change's
  project is never stamped. It needs a person behind the run.
- `kb_page_activity` stamps the document's space after the read gate, and the
  basis of each listed version. It records no body receipt: no body was read.

`ticket_activity` is the Personal Assistant's own (`personalAssistantOnly`).
`kb_page_activity` is a knowledge tool behind `kb_page_read`'s gate, and like
the other owner-scoped reads it is withheld from a Personal Assistant presence
in a shared room (`PA_PRESENCE_PRIVATE_READ_TOOL_IDS`).

## Verification

- `packages/team-admin/test/ticket-history-db.test.ts`,
  `ticket-history-events.test.ts`, `packages/knowledge/test/page-history-db.test.ts`
  (need `DATABASE_URL`).
- `api/test/ticket-history-route.test.ts`, `document-activity-route.test.ts`.
- `worker/test/db/ticket-activity-history.test.ts`, `kb-page-activity.test.ts`.
- Headless Playwright: `admin/e2e/activity-groups.spec.ts`
  (`pnpm --filter @nessie/admin test:e2e:activity`).
