# Boards

A board has a name, icon, columns and tickets. New board and General settings
offer no style selector or style description. All boards show their owned
tickets without requiring an active iteration. The board directory and project
navigation do not expose iteration planning, on web, iPhone, iPad or Android.
Existing iteration records remain available to their separate APIs; board
creation and update reject `style`.
The agent's board reader names boards, columns and ticket types without a style;
its board creation tool has no style input.
The `20261106160000_remove_board_style` migration drops `boards.style` and
`BoardStyle` while preserving boards, tickets, columns and placements.
It is registered as deploy-incompatible so deployment drains the previous API
and worker replicas before dropping the column; see [redeploying](../deployment/redeploying.md).

Every member of the selected team can open a public project's boards and tickets.
Ticket lists and details still apply run-disclosure checks. Board changes
require project modification authority. The active and archived lists return
an empty array when there are no matching boards; reading creates no boards.
In Project Settings → Boards, New board offers the project's active boards
as column sources on both directory tabs. Cancelling clears the form and its
validation state. During project or board creation, all three clients keep
the form open and prevent changes until the request settles. A failed save
leaves the submitted values available to edit and retry. The project archives
fixture holds the first creation request, rejects it and accepts the retry.
The board removal journey covers reopening the dialog
from Archived boards and choosing an active source on desktop and phone.
An empty archive names only the archived list. New board stays in the
section header because it creates an active board.

Web Project Settings → General and the ticket editor each share one save
line across fields. A successful edit settles only its own fields. Retry
keeps other refused changes available and uses the latest valid typed
values. Leaving an unchanged field sends nothing. A refused visibility
choice rolls back and the save line names the choice Retry would apply.

## Ticket creation

The board's New task and the List view's Add to epic require a resolved,
writable board. An empty or failed board list offers no creation action.
Retry the list to recover. On web the draft stays bound to the board that
opened it. Closing a ticket clears both `task` and `taskTab` and preserves
the board view and filters. A card opens on Details. A direct link can
still select Checklist or Activity for that ticket.

Creating a ticket locks the draft until the server responds. Dismissing
the form during that wait must not hide a refusal. If confirmation is
missing, the form keeps the draft and asks the person to check the board
before trying again. Only a confirmed creation clears the draft.

Web, iOS and Android only offer custom fields and column changes on a
saved ticket. `CreateTicketInputSchema` accepts neither `fieldValues` nor
`columnId`. The board places the new ticket in its first column. Opening
the ticket allows custom field updates through the ticket PATCH and column
changes through the move endpoint. This also applies to tickets added from
an epic, even when its project field definitions are already cached.

Board settings looks up a board in both lists. A match in either list can
open immediately. Only two successful reads without a match establish that
the board is missing. A failed lookup offers Retry for the failed list.

## Paired board creation

The Projects section exposes `nessie_board_create` to paired MCP clients.
It checks `boards_write` and the same project access and modification rights
as the New board dialog, including on retry. The tool rejects channel roots,
archived or deleted projects and projects the person cannot change before
waiting for a key. After locking the key and project, it checks the project
again and rereads the credential, active scopes, token generation, organisation
blocks, selected team grant and pairing setting. Local membership and the
organisation role come from current rows. For UOA teams, admission checks live
roles before dispatch. The transaction verifies the selected team's exact
proof and expiry without calling UOA. A withdrawn proof or lost access returns
the same refusal as an unreachable project.
Only `projectId`, `name`, a UUID `idempotencyKey` and optional `copyFromBoardId`
are accepted. The tool requires an active source in the same project for a
new copy. REST can still copy an archived board. Both preserve column state
bindings and ticket types. Tickets, source connections and external links stay
put. REST, worker and paired creates lock the project before reading a source
or choosing the next board position.

### Lock order

- Paired creates take the receipt key first, then the project row for update.
  REST, worker and paired creates lock the project before reading a source or
  choosing the next board position. Removal locks the project before its
  sources and tickets. Column editing locks the project before rechecking the
  board and changing columns.
- A paired create never takes the organisation audit-chain lock while it holds
  the project row: `board.created` is written after commit. Channel approval
  and ticket-work completion take the audit-chain lock before message writes
  whose archive trigger shares the project lock, so the reverse order would
  deadlock.
- Known gap: Family list repair (`team-starting-set.ts`) chooses a position
  without the project lock, so a repair racing a regular create can give two
  boards the same position. Locking there first needs a channel/project lock
  order that other paths do not yet share.

### Retries and links

The PostgreSQL advisory lock and receipt use the same organisation, team,
person, paired credential and key. Other connections and teams can use the
same UUID independently. The receipt stores the board ID and a hash of the
project ID, parsed name and optional copy source. UUID case makes no difference.
Changing those inputs within the same scope returns a conflict.

Creation writes the board and its receipt in one transaction, then records a
single `board.created` audit event with the request's IP address and user
agent. An audit failure is reported and does not undo the board, as for other
audited writes. A retry republishes the project update even if the first
publish failed after commit.
The response omits `boardUrl` for unavailable addresses and all Family teams.
The shared Family address cannot select the right family. An archived board
returns its original ID with `archived: true` and no link. Deletion
leaves the key spent and a retry reports that the board was deleted.

## Column editing and ordering

Board settings → General and Columns accept trimmed names up to 120 and
80 UTF-16 units respectively. On the web, an existing name saves after a
pause, on Enter, on blur or when the field unmounts. Do not submit empty,
overlong or unfinished composition text. A newer edit supersedes a queued
one. Compare it with the last confirmed name when sending so undoing an
in-flight change still works. A refused rename restores the last saved name
and offers Retry until the next edit. The native apps validate the same
limits before Save or Add column.

Board settings → Columns owns column names, optional emoji and order. The
board's Configure → Board settings doorway opens the same settings page.
Three-bar handles reorder with pointer, touch or keyboard (Space to pick up,
arrow keys to move, Space to drop, Escape to cancel). A failed save restores
the confirmed order and shows an error; the same handle can retry.

Custom boards hide category selectors and external-state bindings. A new custom
column uses the existing `todo` category; renaming or reordering never changes
categories, ticket status or placement. Category and binding controls appear
only when a source belongs to this board, including sources without mapped
states. A sibling board's sources do not expose controls or binding choices.
Provider-managed boards retain their existing provider-owned columns.

`PATCH .../boards/:boardId/columns/:columnId` with `position` moves a column to
that zero-based index, clamped to the last index. The existing editable-board
transaction locks the project and rechecks managed/archive ownership. The move
shifts intervening columns and normalises positions together, including old
duplicate or sparse positions. One failed transaction changes none of them.
The client sends one mutation per drop and holds its proposed order until the
confirmed board read returns; it never swaps two independent requests.

## Removal and archives

Boards own their tickets. Removing a board never implicitly moves work to the
default board. The home for removal is the board's General settings, reached
from its Configure menu or Project Settings → Boards.

The removal dialog asks what happens to the entire owned ticket pool, including
tickets hidden by a filter, render limit, or ticket archive:

- **Delete all tickets:** a second confirmation names the permanent deletion.
  Delete the board, its local tickets and their dependent records, its labels
  and ticket types, and disconnect its sources. Never delete issues in Linear
  or another external provider.
- **Archive board:** materialize any default-board ticket ownership, retain the
  board and tickets read-only, pause its sources and disable scoped scheduled
  work and machine access. Its ticket types and epics are frozen with it. Project
  Settings → Boards → Archived boards is the directory and opens the same board
  renderer in read-only mode.
  Search, message links and bookmarks first resolve the ticket's current board.
  If the active directory lacks it, check that project's archive for the exact
  board before showing Retry. A match opens the read-only board with the ticket
  selected. When the board omits a card, its own ticket read must confirm that
  it still belongs to this project and board.
  The shared ticket record reports `viewerCanEdit: false` for an archived board
  or project, including in search and direct ticket reads on mobile. A managed
  board can further restrict a card but cannot grant it back an edit right.
- **Move to another board:** explicitly choose another active board in the
  project. Move the entire pool and source ownership, preserve ticket
  statuses, labels and types, clear obsolete column placements, then remove
  the old board. A type moves by name and role: one the destination already
  has takes its tickets, any other moves across, suffixed with the old board's
  name only when the destination holds its name under the other role
  ([ticket types](ticket-types-and-epics.md) → "Moving and removal"). The pool
  moves whole, so every epic keeps its tickets, and a link to an epic outside
  the pool (one from before epics) is cleared.

A project retains at least one active board. Removing or archiving its default
requires an explicit replacement; a move uses the chosen destination. Archived
boards cannot become default or receive new work. An archived board can later
be deleted or its tickets moved; this does not automatically resume its sources.

## Sources and concurrency

A source stores its owning boardId; creating a source in the UI requires
choosing that board. Machine callers without a board bind to the current
default once, rather than following later default changes. Existing sources
and their implicitly owned imported tickets are backfilled to the project's
current default. Historical deleted board
ownership cannot be reconstructed by that migration.

Removal and inbound item application acquire the project-row lock.
Application re-reads the live source under the lock, so a stale queued job
cannot recreate deleted tickets. The database protects archived tickets,
comments, checklists, placements, imported assets, links, labels, ticket types and columns against
writes from other entry points. An archived source stays paused and read-only even if an old
sync completes or a stale client attempts to resume it. The source strip
includes sources owned by the board even before they have tickets.

The API accepts POST /api/v1/tasks/projects/:projectId/boards/:boardId/remove with a
discriminated delete (requiring confirmed: true), archive, or move body.
The former implicit DELETE route is removed. All writes retain the project
modifier gate; all reads retain project entitlement and ticket disclosure
filtering. GET /api/v1/tasks/projects/:projectId/boards?archived=true is the archive
directory. Removal records the disposition and ticket count in the audit
transaction.

GitHub repository connections initialize Open, In Progress and Closed on a
dedicated source board. Existing column identities are reused; mixed boards
keep their established layout. The label/state contract and focused checks are
in [GitHub board sources](../testing/github-board-sources.md#repository-issue-workflow).

## Verification

The `test:checklists` Turbo gate on `@nessie/team-admin` also covers board
placement. Its concurrent default-switch case observes the PostgreSQL lock
queue before starting each writer, with no fixed-delay ordering assumption.

The board-lifecycle database suite covers destructive confirmation,
complete-pool deletion, stale imports, archive immutability, explicit
destinations, future source imports, and invalid/last-board refusals.
Existing label and standing-policy suites cover preserved label links and ended
machine authority; the ticket-type database suite covers the move's types by
name and role, and an archived board's frozen types; the hierarchy database
suite covers the move keeping every tree and clearing a stale link, and a
default-board change keeping a tree on one board. The headless admin test:e2e:board-removal suite covers desktop
and phone selection, cancelling the second confirmation, all three payloads,
the archived-board doorway and readable ticket snapshot, and explicit source destinations.

## Board sharing

A person in the original team can explicitly share one board with another UOA
team they belong to, including one in another organisation. The receiving
team opens it from the project directory. Its selected team, current membership
and live board grant qualify each read and ticket edit. The grant gives no
access to the project or its other boards. Sharing preferences belong to the
original team. A person with view-only source access can grant view access.

Board editors can also grant **Can view and comment**, **Can create and edit own tickets**, or
**Can edit**. All four levels can read the board and ticket discussions. Commenting adds a
text comment to the Nessie ticket. With own-ticket access, creation assigns the ticket to
the caller. Only its current human assignee can edit via that grant. Reassignment or
unassignment leaves viewing and commenting available. The edit checks the assignee in the
database update alongside the ticket version. Existing managed, archived and workflow
ticket editing restrictions still apply. Archived tickets have read-only discussions.
Run `pnpm exec turbo run test:shared-boards --filter=@nessie/api` with an isolated
`DATABASE_URL` to exercise grants, handoff, commenting and revocation.
