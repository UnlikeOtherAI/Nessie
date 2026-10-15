# Clients activity rooms

Clients owns its internal agent activity rooms. A `client_channel` is owned by
its account's selected team and has no project. Every ordinary channel still
requires a valid project; the database enforces this distinction. Room creation
never creates or borrows a project to carry Clients activity.

The migration detaches existing Clients rooms in place. Room ids, threads,
messages, runs, agent bindings and pending approvals remain intact. Existing
work resumes in the same room; detaching a room must never recreate or cancel it.

The shared channel-team predicate admits project-free Clients rooms through
their explicit team. Project-based channel authority retains the project's team.
Clients room reads still require the account's current entitlement. Ordinary
channel directories, project menus, search, favorites and recents exclude this
structural room type; account and conversation activity are reached in Clients.
Activity events publish only to the room's lane; ordinary organisation/agent
discovery broadcasts and stale channel subscriptions cannot carry this feed.

Clients' Inbox Accounts and Lifecycle groups are independent small folds using
the shared SidebarMenu disclosure. Each choice is remembered for the admitted
server, account, organisation and selected team. Records keeps its independent, initially collapsed stage disclosure.

Account badges count conversations with unread inbound messages needing
attention in `needs_reply` or `needs_routing`, using the viewer's existing read
marker. Replied, no-reply, deleted, imported and outbound messages do not count.
Counts are aggregated in the database inside current selected-team entitlement;
reading a conversation removes only that viewer's news.
An unbound local install requires both team membership and active organisation
membership. Retained team rows cannot admit a deactivated person; UOA-bound
installs continue to use the live upstream roles from request admission.

The retained work feed lives at `/comms/accounts/:id/activity`, opened from the
account's Agents section and the conversation's Agent activity action. The
account doorway opens the newest retained work thread through one bounded,
deterministic read. A `thread`
query selects work belonging to that same account room; a foreign thread is
refused. It reuses the shared conversation workspace as a read-only activity
surface, without joining, favoriting or placing the room in Channels. Read-only
thread/feed/stream routes verify live Clients membership. Explicit agent steering
retains the endpoint responder/manager post grant; read access and stale room
membership cannot authorize a post. Reply review remains in the owning
Inbox conversation dialog.
The account activity doorway remains visible to entitled readers who cannot
manage agents, and on disconnected accounts with retained work. Agent roster
queries and editing controls still require the account's management capability.

This migration is deploy-incompatible with the previous Clients room writer.
The immutable migration manifest requires draining old API/worker replicas before
applying the ownership CHECK, then starting the release whose room writer uses
`projectId: null`. Nullable-column compatibility alone is insufficient: an old
writer would otherwise violate the new CHECK.

Focused verification uses `DATABASE_URL=… pnpm exec turbo run test:clients-ownership
--filter=@nessie/api --filter=@nessie/admin --filter=@nessie/team-admin
--filter=@nessie/runtime --filter=@nessie/memory --filter=@nessie/worker
--filter=@nessie/mcp-manage
--concurrency=1`. The database gate
covers current team and revoked access, stale membership/favorites, per-viewer
inbound news, foreign thread refusal and an isolated upgrade preserving room,
thread, run and approval references. The admin portion also holds the shared
query-key identity, translated account/activity Back destinations in all seven
locales, and lazy route coverage across the declared router modules. The local headless `test:e2e:clients-menu`
journey covers the small independent folds and visible news at desktop/phone
widths. `test:e2e:clients-activity` verifies the retained feed has no join, favorite
or chat-composer affordance, and that changing selected team isolates the two
fold preferences across reloads; browser work stays outside CI.

A Clients room's disclosure and recall destination implies organization, team,
channel and its bound agents, with no project audience. Retained message/source
bases keep their original restrictions; detaching ownership does not remove
historical source fences. Project-only tools refuse an internal room rather than
borrowing a project from the session.

Ordinary admin navigation applies the shared `isProjectOwnedChannelRecord` type boundary before building project branches, starred channel links, search links, or channel mentions. Clients activity records stay on the account-owned doorway even when stale local records retain an old project binding.

App access from an agent bound only to a Clients room can reach the owning team installation; it implies no project installation.

Message indexing and delegated disclosure carry the room’s absent project as absent ownership, retaining all consumed project restrictions. Project-only document reviews and operator calls require a real project before writing work.

Clients read and local deactivation checks share the canonical runtime membership helper,
re-exported by team administration. Request admission roles and identity-backed
delivery checks honor the same UOA team binding; local installs require active
organisation membership. Internal activity events use only the room lane.

Human memory capture also excludes Clients-owned rooms from arbitrary channel
memory audiences, including organization owners and rooms with stale channel
membership or legacy project bindings. Agent recall keeps its existing resolved,
account-bound scope. The API `test:clients-ownership` gate includes the thought
audience fixture, which evaluates nested selected-team and ordinary-room filters
and covers sibling public/private rooms, nullable ordinary rooms, and Clients
capture refusal.

Explicit Clients activity channel and roster reads resolve the live owning
endpoint before requiring a project for ordinary rooms. The selected-team,
organization and deletion checks apply first; an ordinary project-free room
still has no read authority. These exact owning reads do not add Clients rooms
to ordinary directories, search, favorites, or arbitrary memory capture.
