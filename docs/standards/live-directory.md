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
- Documents spaces, folders and document titles use the knowledge provider's
  creation/version/move/delete paths. Document collaboration events concern
  an open document; they are not a menu-wide directory producer. A knowledge
  metadata event must be emitted after commit from every provider write path,
  then read one entitled page/space and repair the corresponding tree branch,
  including old and new parents for a move. The project Docs menu must reuse
  that same Finder projection.
- Machine-authored channel/project changes and agent creation/updates made by
  worker tools need publication from their shared mutation owners. Existing
  tool-policy and deletion `agent.updated` producers continue to work, but
  the HTTP publishers above do not imply coverage for every worker tool.

The focused checks and headless controlled-boundary journey are recorded in
[focused gates](../testing/focused-gates.md#live-directory-rows). Their synthetic
names and WebSocket frames prove rendering/cache behavior; they do not prove an
upstream UOA or CRM notification, native-device delivery, or production state.
