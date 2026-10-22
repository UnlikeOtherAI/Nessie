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

The shared activity subscriber coalesces listeners into one exact
`GET /api/knowledge-base/directory/pages/:id` or `spaces/:id` metadata read.
These presenters retain selected-team, live space/share access and retained
version-source checks. Page responses reuse the body-free summary projection;
space responses provide one viewer-specific Finder root row. No full tree,
space catalogue or database reload is used.

The adapter repairs loaded Finder trees, parent child ids, the project Docs
projection, space/root rows and Latest/Shared with me captions. Added rows enter
only entitled corpora; a page share cannot insert a private page into an ordinary
space tree. A move removes the row from its previous space and updates the new
space. A refused or deleted resource removes the cached row. Mounted editor
metadata changes preserve its loaded body. Late reads from a retired team
are discarded. Space names and ancestor-folder captions in virtual rows use
the same exact-row updates.

These events use the existing non-durable team lane. An uninterrupted activity
socket receives committed updates; disconnected tabs recover through the
existing reconnect snapshot/read behavior rather than replaying directory
metadata events. External knowledge providers are covered only when their sync
writes enter the native knowledge tables.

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
- Clients' mailbox/account labels, contact lists and lifecycle stages use
  separate account, connected-mail, contacts and CRM services. The current
  `comms.contacts.updated` notification carries no affected id and
  `useCommsRealtime` broadly invalidates contact/CRM families. Precise Clients
  menu updates require entity ids/revisions from those mutation owners and
  their external provider notifications, plus targeted menu adapters.
- Machine-authored channel/project changes and agent creation/updates made by
  worker tools need publication from their shared mutation owners. Existing
  tool-policy and deletion `agent.updated` producers continue to work, but
  the HTTP publishers above do not imply coverage for every worker tool.

The focused checks and headless controlled-boundary journey are recorded in
[focused gates](../testing/focused-gates.md#live-directory-rows). Their synthetic
names and WebSocket frames prove rendering/cache behavior; they do not prove an
upstream UOA or CRM notification, native-device delivery, or production state.
