# Agent ownership, visibility and edit authority


- **An agent belongs to a person, and the org tree is a read-time JOIN — never
  a stored hierarchy.** `Agent.ownerUserId` (stewardship: their "virtual
  employee") is the only local fact behind it; people, roles, teams and
  lifecycle come from UOA live on every read. There is deliberately **no human
  reporting edge**: UOA's roster carries no manager field, and an edge that
  decided authority would be the second org hierarchy the SSO invariant forbids
  whatever table it sat in. Tenancy is enforced at the admission boundary for
  UOA-bound organisations: the owner is a stable principal, and the selected
  team's current UOA membership is checked without persisting a local copy.
  Local organisations retain a database guard requiring an owner membership
  row in the same organisation, including writes outside `createAgentRecord`
  such as `spawn_subtask`; removing that row while an agent refers to it is
  refused. A CHECK keeps ownership off system-managed and org-less agents (the
  PA is one org-singleton row serving everyone). Local deactivated rows are
  retained, so **every read re-derives `deactivatedAt: null`**. One predicate,
  `buildVisibleAgentWhere`, is shared by
  `listAgentsForUser`, `isAgentVisibleToUser`, and every access rule that derives
  a human audience from an agent, so list, detail, and derived access cannot
  disagree. It takes the selected team as a required `teamId` and checks it
  before every arm: an agent is in the team it records (`Agent.teamId`), and
  one of another team is absent — for an organisation owner or admin, whose
  unbound arm reaches every agent of that one team, and for somebody who is in
  both teams ([team model](team-model.md#the-team-is-the-data-boundary)). Its stewardship arm's conditions are load-bearing — the live-membership
  join (the branch widens by pointer equality, so without it a deactivated
  member keeps seeing their agents) and `parentAgentId: null` (else owning one
  agent pours every unreaped `spawn_subtask` child into that list forever).
  `Agent.visibility = private` is the deliberate exception to org-owner
  omniscience: every entitled agent read composes `buildAgentVisibilityWhere`,
  and only the private agent's live owner passes its private arm — an org owner
  never sees another person's private agent. Subtask children inherit both
  owner and visibility so delegated private work cannot mint team-visible
  rows. A private agent is created atomically with its exact owner-only
  `agent:{org}:{owner}:{agent}` home DM, and the worker refuses any run outside
  that home or the agent's own trigger thread before inference. Addressing it
  from New message (`POST /api/v1/messaging/channels/conversations`) opens that home, for
  its live owner alone and at member level (`resolvePrivateAgentConversation`,
  after the DM-homed system agents), and its record carries `dmAddressable` so
  the address book offers it to that owner; named with anybody else it is
  refused in words. A home deleted with its project is refused rather than
  returned or revived (an archived one still opens), a missing one is
  re-provisioned once even when two addresses race, and the home binding is
  never removable (`unbindAgentFromChannel` answers it as absent, which tells
  an admin nothing about another person's agent). The ordinary DM paths bind
  team-visible agents only: the database refuses every other private binding,
  and it used to do so after the new room had committed, so a first message
  to a private agent failed with "Could not start chat." and left an empty
  room behind. That home's
  channel record names no person on the other side (`dmUserId` is null,
  `isPrivateAgentHomeDmKey`): its key ends in two ids like two people's DM, and
  reading the agent's id as a person's sent the room's title star to a user
  favourite that could not exist. Conversation lists, search and single reads
  use the current agent name for the viewer's own automatically named private
  or shared agent DM. Global Search, channel directory search and
  `nessie_channels_search` use the same name to match, rank and display
  the room. They check agent entitlement separately from room membership
  and keep the original channel destination. Only the General thread takes
  its title from the room.
  A room with a custom slug keeps its label, and authored thread titles stay
  intact even when they match an earlier agent name. Deactivating its
  owner pauses only its triggers and records one aggregate audit transition;
  the administrative Members surface receives the count through
  `GET /api/v1/agents/paused-private-count` and never private rows or names;
  team agents keep running, no private detail is widened, and reactivation
  never resumes automation implicitly.
  Run lifecycle actions are a derived-access rule on the same predicate rather
  than a rule of their own: `loadRunForActor` (`api/src/services/run-access.ts`)
  composes `buildAgentVisibilityWhere` with the channel predicate every channel
  read takes (public in this organisation, or a channel the caller joined), so
  cancel, restart and continue can never grant a run `listActiveRuns` itself
  would not show.
  `loadAgentChildren` takes the viewer's scope for the same reason. Never
  backfill ownership: nothing recorded who created an agent, so old rows read
  `Unowned` and `agent.created`/`agent.owner_changed` now emit instead. The tree
  itself is one `buildPeopleAgentsTree` rendered on `/admin/people` with the
  people source parameterised (UOA roster, or local `User` rows on a no-IdP
  install) — *unowned* and *owned outside this team* stay separate buckets,
  because the roster is team-keyed and a colleague on another team is otherwise
  indistinguishable from someone who left. `resolveLocalUserIdsByUoaSub` is
  org-scoped: `User.uoaSub` is globally unique, so the naive lookup hands this
  organisation a principal id for a stranger. Spec:
  `docs/plans/2026-08-29-people-and-their-agents.md`.
- **Ownership decides who may edit, and "edit" is field-sensitive.** Every
  agent-mutation route gated on the ORGANISATION owner role, so no ordinary
  member could edit any agent — not even the private one they own. It never
  surfaced because the people editing were org owners. `canEditAgent` /
  `assertAgentFieldAuthority` (`@nessie/team-admin`
  `agent-edit-authority.ts`) replace `requireOrgAdmin` at `PUT /api/v1/agents/:id` and
  both avatar routes, and are the one rule chat tools consume too, so routes and
  the Agent Designer cannot disagree. They decide ownership and the admin arm,
  never the team: every agent write first finds the agent inside the selected
  team — `isAgentAccessibleToActor` at the route, or `agentWorkingInTeamWhere`
  composed into the write's own agent lookup (`deleteAgent`,
  `updateAgentAvatar`, the mailbox writers, the local-model prepare route) —
  so another team's agent answers as a missing one, to an admin and its
  steward alike
  ([team model](team-model.md#the-team-is-the-data-boundary)). When the live
  UOA check behind that predicate cannot answer (transport failure, 5xx, 408,
  429, config fetch failure), it throws `AgentAccessUnavailableError` and the
  route answers 503 `UOA_AUTHORIZATION_UNAVAILABLE`, never 404: the agent list
  needs no live read, so a "not found" for an agent it still lists made the
  admin's read cache revoke the whole agent family. A **private** agent is its live owner's
  alone (an org owner *or admin* cannot see it, so cannot edit it); a
  **person-owned** team agent takes its live owner plus organisation owners
  **and admins** (without that override a deactivated steward leaves an agent
  with no editor); a **team-owned** agent — `ownerUserId` null — takes anyone
  entitled to it, plus org owners and admins; a
  `systemManaged` agent takes nobody, refused **in the service**
  (`SYSTEM_AGENT_IMMUTABLE`) rather than only hidden by route invisibility.

  **Admins joined the edit arms on 2026-09-16**, with the project and channel
  visibility change: an organisation admin has owner-level management reach over
  anything they can already see. The three narrower gates deliberately did NOT
  move: private agents remain editable only by their live owner.
  `AgentEditAuthority` and the client's `AgentEditViewer` carry the shared
  `isOrgAdmin` management flag. Membership is resolved live on every call.
  A null owner is a deliberate team-owned state: any entitled member may edit
  the shared agent; placement still checks channel participation and policy.
  Ownership transfers and releasing or claiming a shared agent admit its live
  owner or an organisation owner/admin. The to-do toggle admits organisation
  owners/admins. Both checks fire only on an actual field change, so echoing a
  stored value remains an ordinary edit. The UI says this separately from
  visibility: `Shared` means the agent may work in shared channels, while
  `Team-owned` means it has no individual steward. A shared agent remains
  discoverable only through channels the viewer can see (or stewardship), and
  may be addressed there only by people allowed to post. It is neither
  organisation- nor team-wide discovery, nor a placement grant. Unchanged
  by all of it:
  protected/explicit-grant policy keys (`assertGenericAgentToolPolicyInput` is
  the law for every editor), immutable `visibility`,
  `AGENT_PRIVATE_TRANSFER_UNSUPPORTED`, and the `agent.owner_changed` audit on
  both transfer and release. Details:
  `docs/plans/2026-08-29-people-and-their-agents.md`; decision:
  `docs/plans/2026-09-02-agent-designer-global-agent.md` → "Edit authority".

- **Deleting an agent is a soft delete, and the revocation is the point.**
  `DELETE /api/v1/agents/:agentId` and the assistant's `agent_delete` share
  `deleteAgent`, which finds the agent inside the caller's selected team first:
  another team's agent is a 404 exactly like a missing id, for an organisation
  owner or admin and for its own steward, and nothing is revoked. Then it takes
  exactly the authority editing takes
  (`resolveAgentEditAuthority`, so owner-or-admin for a person- or team-owned
  agent, the live owner alone for a private one, and `SYSTEM_AGENT_IMMUTABLE`
  for a `systemManaged` one). It stamps `Agent.deletedAt` and keeps the row,
  because an agent carries audit history — runs, messages, approvals, tasks,
  ledger entries — that a hard delete would take with it. A hard delete is not
  merely undesirable but impossible: three foreign keys are `onDelete: Restrict`
  (`ExecutorPrivateAssignment`, `ExecutorAgentOperationGrant`,
  `ExecutorAvailabilityCandidate`) and `AgentBrowser` is `NoAction`.

  Keeping the row is the easy half. **A row that still exists is a row that
  still works**, so the same transaction revokes every live capability:
  bindings, triggers, queued and in-flight runs, the auto-created
  "<name> — Documents" space's `ownerAgentId`, the mailbox, and the four kinds
  of grant (`SendAuthorizationGrant`, `ToolGrant`,
  `ExecutorAgentOperationGrant`, `MailboxConnectionAgentAccess`). Two doors stay shut afterwards: run
  admission refuses a soft-deleted agent (a job already in the queue can still
  arrive), and `resolveMailboxByAddress` — the single inbound chokepoint —
  drops mail to a deleted mailbox. The mailbox **address is held, never
  released**: `AgentMailbox.agentId` is `@unique`, so re-binding it would let
  mail sent to a person's old agent silently reach a new one.

  `buildVisibleAgentWhere` filters `deletedAt: null`, which is what makes the
  agent disappear from every read — including knowledge, whose predicate
  composes it. `AgentRecordSchema` does not expose `deletedAt`; the delete is
  signalled by the row's absence, and the realtime nudge reuses `agent.updated`
  rather than introducing a kind older replicas would not know during a
  blue-green swap. Child agents keep `parentAgentId` pointing at the deleted
  parent, and core documents are left intact: both are audit trail, which the
  soft delete exists to preserve. Contract:
  `docs/plans/2026-09-16-project-and-channel-visibility.md` → "Agent delete
  contract".

## Publishing an agent

[Agent Store](agent-store.md) publication requires current edit authority and
read access to the Documents home, within the selected team. Visibility alone
is not authority to publish. Installing creates a new agent owned by the
installer; ownership and authority of the source never travel.

Agent rename, creation and cloning notifications and the admin's targeted
one-agent cache update follow [live directory rows](live-directory.md).

The browser check in `admin/e2e/agent-sharing/run.mjs` uses a synthetic
owner. The saved agent keeps its visibility while a transfer or claim
refreshes the owner from the detail read. The `?scenario=create` draft
exercises Private and Shared before creation without writing an agent.
