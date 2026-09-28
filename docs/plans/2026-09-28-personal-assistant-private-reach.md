# Personal Assistant: per-person to-dos, private mailboxes, "<Name> (PA)" in shared rooms

Status: proposed, 2026-09-28. Follows PR #848 (the PA holds every builtin,
`docs/standards/personal-assistant-tools.md` → "The Personal Assistant holds
every builtin, whatever its policy says").

## The owner's requirements

1. The Personal Assistant has to-dos, and each person's to-dos are their own.
2. The Personal Assistant can use connected (SMTP/IMAP) mailboxes, and they
   stay private to the person.
3. In a shared room, when the PA posts, it posts as "me and the PA": the
   person's own name on their behalf, marked "(PA)" — e.g. "Ondrej Rafaj (PA)".

## Facts this plan rests on

The PA is ONE `Agent` row per organisation (`agentKind =
'personal_assistant'`, `systemManaged`), shared by every member. Each member
talks to it in their own private DM (`dmKey = pa:<org>:<user>`), and may add a
**presence** of it to a shared room: the binding carries `principalUserId`, and
`runActorContextForCandidate` (`worker/src/run/orchestrate-candidates.ts`)
makes the principal the run's `effectiveUserId` while the actor stays the
member who posted — who may be anyone in the room. Every per-agent store is
therefore shared by the whole organisation unless it is keyed on a person.

The person a PA run acts for is `resolveEffectiveUserId`
(`worker/src/run/pa-tools/access.ts`) in every run shape: the poster in the PA
DM (stamped by `withDelegatedSystemDmIdentity`), the principal in a presence,
the trigger's author (`launchOrigin.userId`) on a schedule.

### To-dos today
- `Agent.todosEnabled` is false for the PA and pinned: no user or tool path
  can write it (`agent-update.ts` pins it for system rows; the create/update
  routes refuse). The worker withholds the three to-do tools
  (`resolveWithheldRunToolIds`).
- The API's to-do routes 404 for the PA: `loadAvailableAgent`
  (`api/src/routes/agent-todos.ts`) goes through `isAgentAccessibleToActor`,
  which hard-codes `systemManaged: false`.
- Nothing is keyed on a person. `AgentTodo.createdByUserId` is null on every
  worker-created to-do and is the tick/cancel authority key;
  `AgentTodoTemplate.createdByUserId` is overwritten by every editor; a to-do's
  template FK only ties it to a template of the same agent.
- Switching the flag on as-is leaks at once: `loadAgentTodoPromptFacts` puts
  every open to-do and active template of the agent into the prompt;
  `todo_start {todoId}` adopts another member's open to-do and re-homes its
  `threadId`; templates, the scheduled kickoff's historic list, trigger
  `todoTemplateId` validation and `ticket_checklist_apply` are agent-wide;
  proposals route to every org owner and share one ceiling of 10; the to-do
  tools are not withheld from a presence, and `completion.ts` stamps a
  `todoRef` card into the shared room.

### Mailboxes today
- Reach is `listReachableMailboxes` (`packages/team-admin/src/mailbox-connection-access.ts`):
  connections with a `(connection, agent)` access row; a personal mailbox only
  when `effectiveUserId === ownerUserId`, a team mailbox wherever the agent is
  asked. The tool, the send gate, mail presentation and Check access all call it.
- `setMailboxAgentAccess` refuses a system agent a row, so the PA reaches none
  (it holds the tools since #848).
- Google is the precedent: `selectUserGoogleConnection` reads the requesting
  person's own account, no per-agent row, user-scope disclosure stamp.
- A presence withholds explicit-grant tools **unless the PA's one shared
  `toolPolicy` sets them `true`** (`isWithheldFromPersonalAssistantPresence`) —
  one write would open every member's presence.

### Presence posts today
- The presence's final reply is re-attributed by `completion.ts` to the
  principal: `role:'user'`, `userId: principal`, no `agentId`,
  `metadata.delegatedByAgentId`, `onBehalfOfUserId: principal`, placed
  top-level. It renders as the principal's own message — their name and avatar,
  no PA marker.
- Its side posts (failure notices, cards, doorways, approvals, DeepWater
  messages) are `role:'assistant'`, `agentId: PA`, `onBehalfOfUserId`. The
  admin names them from the channel's current presence roster ("<Owner> – PA",
  English built in `api/src/services/channels.ts`), so the chrome vanishes when
  the presence is removed, and many surfaces (thread inbox, drawers, search,
  push, alerts, reply summaries, earlier-message chips) show "Personal
  Assistant" or the bare person.
- PA posts into rooms from elsewhere — `send_message` from the PA DM, a PA
  `schedule_task` fire — are `role:'user'` rows with `delegatedByAgentId` and
  no marker. A granted ordinary agent's `send_message` writes the same shape.

## Design

### A. One privacy rule for a presence (lands first)

A presence acts for its principal while anyone in the room may be asking, so
it never touches what is private to the principal, **whatever the PA's shared
policy says**. `isWithheldFromPersonalAssistantPresence` becomes unconditional
for:
- every `requiresExplicitGrant` builtin (Gmail, Calendar, contacts, connected
  mailboxes, mail presentation, browser, `send_message`, DeepWater updater,
  board creation) — dropping the `toolPolicy === true` override #848 kept;
- the to-do tools (so a principal's checklist never reaches a room), and
  run setup skips `loadAgentTodoPromptFacts` and `completion.ts` stamps no
  `todoRef` on a presence run.

The per-call gate already requires the resolved set, so this holds per call.
Standard: `personal-assistant-tools.md`.

### B. Mailboxes: the requester rule, personal mailboxes only

- `listReachableMailboxes` looks up the agent's kind itself (four callers must
  not drift). For the PA: `{organizationId, status: 'active', ownerUserId:
  effectiveUserId}`, the effective user re-read as a live organisation member
  (`activeMemberFor`), `[]` without one, **never a team mailbox, never an
  access row**. Every other agent is unchanged.
- The send gate inherits it: the approver is the connection owner, i.e. the
  person asking; the frozen preview goes only to them.
- `setMailboxAgentAccess` keeps refusing the PA. `email_account_agent_access`
  on the PA's own id answers truthfully ("your assistant already uses your own
  mailboxes in your own conversations, and never a shared one"); the PA's
  `NO_MAILBOX` text points to Connected accounts.
- Reporting surfaces say the same: Agents with access on a personal mailbox
  shows a fixed Personal Assistant line for its owner (no switch); Check access
  gains a PA path (direct → pass; in a shared room → "a presence never uses
  your mail"; unattended → the schedule's author); `email_account_list` notes
  it. Copy in all seven locales.
- **Team mailboxes stay out of the PA's reach.** A team mailbox is shared by a
  team, not private to a person, and the PA row is every member's. A later,
  separate decision could add "a `(team mailbox, PA)` row set by an admin,
  plus a live check that the requester is in that team" — not in this plan.
- Standards: `connected-mailboxes.md`, `personal-assistant-tools.md`,
  `docs/connected-mailboxes.md`.

### C. To-dos, each person's own

Two PRs, because the flag must not flip before the scoping is deployed: during
a blue-green swap an old worker would serve the unscoped list.

**C1 — scoping (flag stays false).**
- Schema: `ownerUserId String? @db.Uuid` on `AgentTodo` and
  `AgentTodoTemplate`, FK `User` `onDelete: Cascade` (a person's private
  checklist goes with them), index `(organizationId, agentId, ownerUserId,
  status)`. Null for every ordinary agent (agent-wide, unchanged). For the PA
  it is required, enforced in the one service layer
  (`packages/team-admin/src/agent-todo-*.ts`), and a PA row with a null owner
  is invisible, never "shared". No backfill: the PA has never had a to-do.
- One owner rule: `todoOwnerFor(agent, effectiveUserId)` returns the person
  for the PA (refusing when there is none) and `null` for an ordinary agent;
  every read and write takes it — `loadAgentTodoPromptFacts`, list/get,
  create-from-template (template must have the same owner), standalone create,
  `claimAgentTodoForRun`, steps, cancel, template list/get/create/update/
  archive/activate, the scheduled materialize and the kickoff's historic list,
  trigger `todoTemplateId` validation (owner = the trigger's author, on create,
  update and resume), and `ticket_checklist_apply` (owner-scoped template,
  `user` disclosure scope for the PA instead of an `agent` scope no one holds).
- Worker tools (`worker/src/run/pa-tools/todos.ts`) pass the owner. A PA
  proposal pins `requiredApproverUserId` to the person (never "any org owner"),
  its lock key and pending ceiling are per person, the approval effect
  activates with the owner.
- API: `loadAvailableAgent` gains a PA arm modelled on
  `resolveAgentTriggerHolder` — the caller is the owner; no org-owner override
  on a PA to-do (tick, cancel, template writes); Run now only in the caller's
  own PA DM, stamping `effectiveUserId`. `isAgentAccessibleToActor` is not
  relaxed (it guards other surfaces).
- Realtime: `agent.todo.updated` for a PA to-do goes to the owner's user scope,
  not the organisation (a new kind stays inert for the previous build:
  `scopes: []`).
- Admin: the PA DM's To-dos tab and the to-do card work for the member on their
  own PA; edit affordances are "yours", not `useIsOwner`.

**C2 — switch on.** `todosEnabled: true` in `createPersonalAssistantAgentData`
and a `runReconcile` backfill for existing PAs; the PA tool list copy drops the
to-do exception; standards updated.

### D. "<Name> (PA)" in shared rooms

- Stored shape: keep what exists. The presence final reply stays a `role:'user'`
  row of the principal (edit/delete stay theirs, engagement semantics and
  private-conversation lineage unchanged); side posts stay assistant rows with
  `onBehalfOfUserId`. Nothing new is persisted and no name is ever written:
  `User.displayName` is a UOA mirror, so the label is derived at read time.
- One read-time field on every message projection, resolved on the server:
  `postedByPersonalAssistant: { agentId }` when the row is the PA's on a
  person's behalf — `role:'user'` with `metadata.delegatedByAgentId` naming an
  agent whose `agentKind` is `personal_assistant` (a granted ordinary agent's
  `send_message` does not qualify), or an assistant row whose `agentId` is the
  PA and that carries `onBehalfOfUserId` — outside that person's own PA DM.
  `author` is the person in both cases (batched `User` lookup on
  `onBehalfOfUserId` for assistant rows), with a localized fallback when the
  person is gone. Mirrored on thread-activity, search results, reactions and
  the SSE `stream.start` (so the thinking bubble is named).
- Every client renders `t('{{name}} (PA)')` from that field — feed rows and
  headers, earlier-message chips, reply summaries, thread inbox, drawers,
  search, reactions, the live bubble — with the person's avatar and a small PA
  badge; roster lookups for naming go away. The roster row and mention
  typeahead show "<Name> (PA)"; the stored mention token keeps matching old
  "– PA" tokens and new "(PA)" ones.
- Server-formatted text: push titles (`push-dispatch.ts`, `reply-push.ts`,
  catalogue key in seven locales), alert actor names, search's author column.
- Every viewer sees the same label, the owner included (the 2026-08-30 spec's
  "owner sees Personal Assistant" is superseded for shared rooms). In the
  person's own PA DM the PA stays "Personal Assistant".
- Standards: `personal-assistant-tools.md`, `global-agents.md` (reply
  re-attribution), the 2026-08-30 agent-scopes plan; a localization key per
  locale.

## Sequencing (each merges to main when green)

1. **A + B** — presence rule and private mailboxes (one PR: B widens reach, A
   must already bound it).
2. **C1** — per-person to-dos, flag off. Deployed before 3.
3. **C2** — flag on.
4. **D** — "<Name> (PA)" attribution (independent of 2–3).

## Verification

- DB tests: two members' PA to-dos, templates, proposals and triggers never
  cross; a presence run gets no to-do tool and no prompt facts; the PA reaches
  its requester's own mailbox, never another member's, never a team mailbox,
  nothing without an effective user; the send approver is the requester; a
  presence gets no mailbox or Gmail tool even with `toolPolicy` true.
- Read-model tests: each PA post shape gets `postedByPersonalAssistant` and
  the person as author; a granted ordinary agent's `send_message` does not.
- Browser (Minis): the PA DM To-dos tab for two members; a shared room showing
  "<Name> (PA)" on a presence reply and a side post at 1280 and 390 px.

## Out of scope / open

- Team mailboxes for the PA (see B).
- The runtime/catalogue disagreement on connected-app tool defaults (flagged
  separately).
- The org-wide pending-approval ceiling for all PA members' sends (existing).
