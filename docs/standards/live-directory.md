# Live directory rows

The admin shell subscribes to the tab's existing authenticated `/api/v1/messaging/activity`
WebSocket. Delivery matches structural scope ids independently of JSON object
key order, including scopes decoded from PostgreSQL jsonb. Current entitlement
is still checked before delivery. An agent display name is the agent's `name`, not a conversation's
independent `title`. Renaming an agent never renames its conversations.

## Agent records

Agent insertion, name/visibility/owner/team changes, soft deletion and relevant
product grants publish `directory.updated` with `kind: agent` and the stable id.
Transactional PostgreSQL triggers cover HTTP writes, worker tools, imports and
provisioning through the same mutation owner. Notifications contain no name.
They target the owning team; a teamless system agent hints each existing human
team, whose exact read still decides entitlement. A rollback emits nothing and
a no-op metadata save stays quiet. Existing `agent.updated` policy events retain
their targeted subresource refresh behavior.

Each receiving QueryClient coalesces simultaneous subscribers into one
`GET /api/v1/agents/:agentId` read. That endpoint uses the list's entitlement
predicate for the selected team. A successful read replaces or inserts that
single row in the visible and system-inclusive catalogues and updates mounted
detail queries. System agents remain excluded from ordinary pickers. The saved
menu projection and identity directory derive from those catalogues, so the
Channels agent entries, favourites, agent page, message author names, search
and recipient pickers share the update. A refusal removes the row. A response
from a retired team generation is discarded, including late refusals.

Loaded task lists, boards, ticket details and epic pages repair matching assignee
and owner display references from that exact record. Saved navigation cards never
acquire profile fields, and renaming a private worker never replaces its public
delegated-owner identity. Pending task snapshots settle before the exact read so
that an older response cannot restore an old name. Assignment ids and task bodies
remain unchanged; a missing assigned person is labelled as unknown, not unassigned.

A second event received while the row is being read schedules one more read;
multiple listeners receiving the same event do not each read it. Server-filtered
Agents pages are invalidated separately: these are bounded pages whose keyset
position and filters the browser cannot recompute from one row. The handler
never invalidates or refetches the whole agent catalogue for either event.

Agent renames through the shared record writer also synchronize the existing
Documents home caption in the same transaction. Its existing id-only
`knowledge-space` hint updates loaded Finder, Tree, Latest, Recent and Get Info
projections through the normal exact-space reader, including explicit home
members who cannot read the full agent record. No-op names stay quiet.

## Channel and project records

Channel/project metadata uses the same transactional id-only publisher, with
`kind: channel | project`. Inserts, renames, archive/deletion, project/team
moves and channel/project grant changes cover shared writers and direct storage
mutations. The team is the owning product team's stable reference; transfers
hint both old and new audiences. Each client reads only `/api/v1/messaging/channels/:id` or
`/api/v1/tasks/projects/:id` through its viewer-specific presenter.

The entitled row replaces its matching cached menu row. A new row is inserted
once; an inaccessible or archived channel is removed from the ordinary channel
menu. A protected room's administrative read does not create membership or put
it into a participant's channel menu. Integrated Clients and dashboard rooms
remain excluded from the Channels list. An open archived channel may retain
its own state. A project rename also replaces that project's cached channel
breadcrumb names. Only mounted project-directory pages refetch; the whole
project and channel catalogues do not. The exact project record includes its
owning `teamId`, allowing additions/removals to repair cached `projectIds`
without reloading the team directory.

## Documents records

Knowledge spaces, page/folder metadata, space membership and page shares publish
`directory.updated` through transactional PostgreSQL triggers. This covers native
HTTP writes, worker tools, provisioning, imports and cross-space transfers,
including their direct storage writes. Notifications contain only resource ids;
titles, bodies and access lists never cross the team notification lane. The team
comes from the space owner's agent, or the non-root owning project, matching
`knowledgeSpaceInTeamWhere`. A cross-team transfer notifies both owning teams.
A rollback delivers nothing. Inserting a new document/file version or changing
the published version publishes the same id-only hint. A changed autosave replaces
its open version with a new id even when the version number stays the same, so it
also announces that content identity. Unchanged autosaves and open-version marker
changes stay quiet.

The shared team-query activity bridge coalesces listeners into one exact
`GET /api/v1/knowledge/directory/pages/:id` or `spaces/:id` metadata read.
These presenters retain selected-team, live space/share access and retained
version-source checks. Page responses reuse the body-free summary projection;
space responses provide one viewer-specific Finder root row. No full tree,
space catalogue or database reload is used.

A changed latest-version id, published-version id or published-only projection
invalidates that document's cached body and history. An open view reads the
new content; a cached inactive view is stale before its next opening.
Metadata-only changes retain the body and do not reset an editor's contents.

The adapter repairs loaded Finder trees, parent child ids, the project Docs
projection, space/root rows, Get Info titles, project Recent documents and
Latest/Shared with me captions. Standalone document windows use the same bridge
and update their page and browser-window titles. Added rows enter
only entitled corpora; a page share cannot insert a private page into an ordinary
space tree. A move removes the row from its previous space and updates the new
space. A refused or deleted resource removes the cached row. Mounted editor
metadata changes preserve its loaded body. Late reads from a retired team
are discarded. Space names and ancestor-folder captions in virtual rows use
the same exact-row updates.

These events use the existing non-durable team lane. An uninterrupted activity
socket receives committed updates. Directory metadata is not replayed after a
disconnection; ordinary fresh route reads recover the current state. External knowledge providers are covered only when their sync
writes enter the native knowledge tables.

Documents space- and folder-access changes also recheck only already loaded page IDs: a direct
page share can remain entitled when the viewer cannot read the whole space.
Folder changes repair loaded Get Info locations as well as Finder captions.

A space/folder refusal does not erase an independently shared page's open body:
only the exact page entitlement read retires that body on refusal. This avoids
navigating a still-entitled reader away while the narrower grant is checked.

## Clients metadata

The Clients shell uses the same activity WebSocket in every route. Contact
lists, connected mailboxes, Google mail accounts, shared endpoints (email,
Meta, SMS and website chat), and CRM stage definitions publish `directory.updated`
with only the changed kind and id. A mail account also names its source.
Database metadata triggers queue these hints in the mutation transaction on
`nessie_realtime`, the runtime's production channel. They cover HTTP routes,
worker tools, imports and public contact forms without route-specific copies.
Rollback emits nothing. Label/status/team/owner changes emit; provider cursors,
leases and last-check timestamps do not. A move or transfer hints both the old
and new audience. Stage hints use the stable team configuration key so replacing
an authority cannot let an old refusal erase its successor. Private mailbox hints use the owner's user lane; a team-bound personal account
requires that owner and the selected team together. Shared
metadata uses its team's lane. No credential or name enters a hint.

Recipients read only the changed contact list, endpoint, mail account or CRM
authority's stage definitions through an authenticated presenter. The contact
list/endpoint presenters check live membership in the selected team; mail
accounts use the existing owner/shared-mail entitlement predicate. Stage reads
resolve the current authority and the reader's provider credentials, without
loading customer records. An inaccessible or deleted row is removed. Late
responses from a retired selected-team generation are discarded, and concurrent
subscribers coalesce. A row update waits for an already pending bootstrap
response so an older collection snapshot cannot overwrite it. A newer event while a read is pending schedules another
read. Names update the shared caches consumed by menu rows, list titles,
mailbox headers, contact-list choosers and lifecycle menus/dashboard labels.
Cached Inbox rows, the open conversation and contact field choices retain
their stable stage keys and take their visible stage names from the changed
definitions. No customer-record collection is reloaded for a stage rename. Removed or
inaccessible stage authorities also retire cached conversation stage chips and
field choices; temporary provider outages retain the last valid labels.
Team-bound user hints remain on the ephemeral lane: the current replay ledger
does not store the owner/team conjunction, and must not replay them as unrestricted
user events. A reconnect bootstraps mounted metadata collections once. Per-row
hints never invalidate them.
Creating or renaming a contact list uses the same precise row reader in the
saving view. A delayed mutation response cannot restore an older name/count
after another viewer has changed it. Contact-list polling is removed.

Changes made directly in DeepCRM require a notification from that provider.
Nessie-owned stage edits advance the authority revision and emit the
hint; this checkout contains no authenticated inbound DeepCRM schema
change producer. The precise remaining dependency is a provider callback that
validates the bound authority and advances that authority's metadata revision.
The existing id-only `crm-stages` consumer then reads fresh definitions for each
eligible viewer. Nessie does not mirror CRM records or infer changes by polling.

DeepCRM's schema owner is `UnlikeOtherAI/deepcrm.live`:
`packages/schema-engine/src/schema/mutate.ts` owns schema revisions and attribute
changes, exposed by `api/src/services/schema.ts` and `api/src/mcp/tools/schema.ts`.
Its `docs/spec/events.md` specifies `schema.changed` and its signed webhook
protocol; `worker/src/deliver/targets/webhook.ts` owns delivery. Nessie still
needs an authenticated subscription/callback binding for that provider contract.
The callback must validate the configured authority's exact organisation/team,
deduplicate provider revisions and advance only that authority's revision.
The integration may not send provider profile/schema contents on the directory
WebSocket or read CRM records as a refresh mechanism. HubSpot is an agent
connector and does not supply the Clients directory's CRM schema.

A changed mailbox's exact directory presenter also returns the current
administrator's optional Add channel choice. The Clients endpoint cache patches
that one choice beside the connected-mail row. Enrolling/removing an endpoint
hints its mailbox too, so the choice disappears/reappears without reading all
endpoints. Directory timestamps are stable within a transaction: PostgreSQL
coalesces repeated hints for the same entity and audience in a bulk import.

The exact mailbox presenter authorizes the account and Add channel choice
independently. An admitted team administrator can receive a shared mailbox
choice when mail-reader entitlement provides no account row. An absent account
never creates a mail-reader grant.

## People

UOA owns profile and membership changes. Its signed `person.changed` webhook
contains the event id, subject and exact organisation/team references. Nessie
verifies the raw bytes, timestamp and configured domain, maps the exact local
team, invalidates bounded in-memory UOA display reuse and publishes an id-only
person hint. Durable exact-team publication makes webhook retries idempotent.
Other API replicas invalidate the same mapped cache before delivering a hint.
The producer contract, authentication and rollout order are in
[UOA directory events](uoa-directory-events.md).

Spreadsheet presence keeps its ephemeral coordinates and drafts, while both the
strip and cursor labels resolve names from the same current identity directory.
A stationary peer therefore takes a rename without publishing another cursor frame.

Each admitted team cache has one directory activity subscriber, including
standalone document windows. A person hint reads only
`GET /api/v1/identity/users/by-subject/:subject`, with the current caller's original proof
and exact selected team. It uses the existing bounded subject-filtered UOA
roster API, never the full organisation directory for a notification. New people
acquire only a stable local subject reference. Product grants remain separate.

The changed row updates the canonical user list and loaded message/reply author
projections; current recipient/mention menus derive from that list. A removed
person leaves selectors, while historical messages retain stable author ids and
an unavailable name. Avatar revisions refetch only that person's authenticated
relay. The current person's changed profile also refreshes the live session
presentation. Filtered administration rosters re-read their mounted bounded
pages. Late responses from a retired selected team are discarded.

Unbound local installations use the same person hint with `source: local` and
an exact local-person presenter. Profile and local membership triggers exclude
UOA principals and bound organisations. This is the existing local authority,
not a second SSO identity store.

The focused checks and headless journeys are recorded in
[focused gates](../testing/focused-gates.md#live-directory-rows). Controlled HTTP
and WebSocket frames prove rendering/cache behavior. Actual upstream webhook
registration, native-device delivery and production state require separate live
proof. Pure exact-team UOA events have durable delivery/recovery; transactional
metadata NOTIFY hints remain live-only and are not a replay ledger.

## Identity authority integration

The directory work inherits the full authority/reference changes from PR #1395.
Its reviewed cutover remains the sole owner of clearing UOA profile, hierarchy
and membership copies. There is no second automatic profile-clearing migration.
The webhook producer must be deployed and configured before its Nessie consumer
is promoted. Merge/deployment is separate from a verified live change reaching
another signed-in browser.

## Spreadsheet human labels

Spreadsheet journal/history rows retain stable author ids. Their current human
labels come from the owning API request's `organizationPersonNames` reader or
the worker tool's `toolPersonReader`, both backed by the reviewed live UOA
resolver and original selected-team authority. The shared knowledge package
receives that reader as a per-call service dependency; it does not read durable
SSO profile columns. A context-free operation keeps the human id and a null
label. Agent names remain Nessie-owned. Request copies reuse the process-owned
workbook caches without storing a caller's identity in the shared service.

Worker text-mention recipients use the original run's selected-team UOA roster
and exact display reader. Private rooms additionally require room membership;
removed UOA people cannot be reintroduced by retained local membership rows.
A context-free machine purpose cannot acquire a human directory. Explicit
recipient-id alert paths retain their existing admission. Local-install textual
mention candidates require the selected team and exclude UOA-subject rows.

Automatic spreadsheet snapshot comments describe the operation without capturing
an actor's profile label; version authors resolve from their stable principal IDs.


Saving views revalidate the committed resource through the same coalesced exact-row
reader. A delayed mutation response therefore cannot restore a name older than a
notification already received. A failed display refresh does not report the
committed mutation as failed; a later event or fresh route read retries it.

Documents writer hooks use the same coalesced exact presenter after rename,
create, move, archive, space settings, uploads and completed transfer writes.
A delayed HTTP result contributes only resource IDs, so it cannot restore an
older title over a newer event. Display-read failures keep the committed write
successful. Body/version writes refresh only that document's content queries;
upload quota counters and explicit transfer progress retain their own reads.

Stationary spreadsheet cursor tags also remeasure when their resolved actor name,
kind or color changes. Directory updates therefore repair both the presence strip
and the existing canvas tag without waiting for a cursor frame or a grid resize.

A project document’s Get Info → Sharing readout keeps project membership as the
access boundary while resolving each member’s current display label. Null profile
names render the shared unknown-person label, including the viewer’s own entry;
a person directory event repairs a loaded member label without changing that
member’s product grant or reloading the project membership list.
Pending initial project-member, selected-team roster and agent-owner snapshots
settle before the exact person read. Older background snapshots are cancelled,
so they cannot restore a name after the event; this starts no catalogue read.
