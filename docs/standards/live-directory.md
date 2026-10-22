# Live directory rows

The admin shell subscribes to the tab's existing authenticated `/api/activity`
WebSocket. An agent display name is the agent's `name`, not a conversation's
independent `title`. Renaming an agent never renames its conversations.

## Agent records

A changed name saved through `PUT /api/agents/:agentId`, agent creation and
cloning publish the existing `agent.updated` event after the mutation succeeds.
Its payload contains only `agentId`; `agentRealtimeScopes` selects the agent's
team (or the existing organisation lane for a system agent) and agent lane.
The delivery gate and the subsequent read retain their existing entitlement
checks. A private agent's name is never included in a team notification.

Each receiving QueryClient coalesces simultaneous subscribers into one
`GET /api/agents/:agentId` read. That endpoint uses the list's entitlement
predicate for the selected team. A successful read replaces or inserts that
single row in the visible and system-inclusive catalogues and updates mounted
detail queries. System agents remain excluded from ordinary pickers. The saved
menu projection and identity directory derive from those catalogues, so the
Channels agent entries, favourites, agent page, message author names, search
and recipient pickers share the update. A refusal removes the row. A response
from a retired team generation is discarded, including late refusals.

A second event received while the row is being read schedules one more read;
multiple listeners receiving the same event do not each read it. Server-filtered
Agents pages are invalidated separately: these are bounded pages whose keyset
position and filters the browser cannot recompute from one row. The handler
never invalidates or refetches the whole agent catalogue for `agent.updated`.

## Channel and project records

`directory.updated` is an id-only event with `kind: channel | project`, published
on the mutation's selected-team lane. The HTTP channel create, rename, archive,
unarchive, delete, join and DM-opening paths publish it; project creation and
update publish it as well. A client reads only `/api/channels/:id` or
`/api/projects/:id`, through the existing viewer-specific presenter.

The entitled row replaces its matching cached menu row. A new row is inserted
once; an inaccessible or archived channel is removed from the ordinary channel
menu. A protected room's administrative read does not create membership or put
it into a participant's channel menu. Integrated Clients and dashboard rooms
remain excluded from the Channels list. An open archived channel may retain
its own state. A project rename also replaces that project's cached channel
breadcrumb names. Only mounted project-directory pages refetch; the whole
project and channel catalogues do not.

## Documents records

Knowledge spaces, page/folder metadata, space membership and page shares publish
`directory.updated` through transactional PostgreSQL triggers. This covers native
HTTP writes, worker tools, provisioning, imports and cross-space transfers,
including their direct storage writes. Notifications contain only resource ids;
titles, bodies and access lists never cross the team notification lane. The team
comes from the space owner's agent, or the non-root owning project, matching
`knowledgeSpaceInTeamWhere`. A cross-team transfer notifies both owning teams.
A rollback delivers nothing. Autosaves that only advance version pointers do
not notify the directory.

The shared team-query activity bridge coalesces listeners into one exact
`GET /api/knowledge-base/directory/pages/:id` or `spaces/:id` metadata read.
These presenters retain selected-team, live space/share access and retained
version-source checks. Page responses reuse the body-free summary projection;
space responses provide one viewer-specific Finder root row. No full tree,
space catalogue or database reload is used.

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
definitions. No customer-record collection is reloaded for a stage rename.
Team-bound user hints remain on the ephemeral lane: the current replay ledger
does not store the owner/team conjunction, and must not replay them as unrestricted
user events. A reconnect bootstraps mounted metadata collections once. Per-row
hints never invalidate them.
Creating or renaming a contact list also applies its returned row in the saving
view; contact-list polling is removed.

Changes made directly in HubSpot or DeepCRM require a notification from that
provider. Nessie-owned stage edits advance the authority revision and emit the
hint; this checkout contains no authenticated inbound HubSpot/DeepCRM schema
change producer. The precise remaining dependency is a provider callback that
validates the bound authority and advances that authority's metadata revision.
The existing id-only `crm-stages` consumer then reads fresh definitions for each
eligible viewer. Nessie does not mirror CRM records or infer changes by polling.

## Independent producers and remaining work

These are separate paths, not guarantees supplied by the events above:

- UOA owns human profiles and organisation/team membership. This checkout has
  no authenticated inbound UOA profile/membership notification producer, and
  its legacy `uoa-profile-mirror.ts` still writes durable profile columns.
  Immediate changes made directly in UOA require an upstream change feed,
  subject/team admission, an API-backed single-person presenter and removal of
  that mirror through a data migration. Do not extend the mirror or fetch the
  entire UOA organisation roster for each notification. Local account creation
  and SSO provisioning also need a person-directory producer; they are not
  covered by `agent.updated`.
- Machine-authored channel/project changes and agent creation/updates made by
  worker tools need publication from their shared mutation owners. Existing
  tool-policy and deletion `agent.updated` producers continue to work, but
  the HTTP publishers above do not imply coverage for every worker tool.

The focused checks and headless controlled-boundary journey are recorded in
[focused gates](../testing/focused-gates.md#live-directory-rows). Their synthetic
names and WebSocket frames prove rendering/cache behavior; they do not prove an
upstream UOA or CRM notification, native-device delivery, or production state.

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
A changed mailbox's exact directory presenter also returns the current
administrator's optional Add channel choice. The Clients endpoint cache patches
that one choice beside the connected-mail row. Enrolling/removing an endpoint
hints its mailbox too, so the choice disappears/reappears without reading all
endpoints. Directory timestamps are stable within a transaction: PostgreSQL
coalesces repeated hints for the same entity and audience in a bulk import.
