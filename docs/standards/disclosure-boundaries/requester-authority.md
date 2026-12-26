# Requester authority

Chapter of [the disclosure-boundaries standard](../disclosure-boundaries.md).

**Rule 4 holds for writes too** (decided by the owner on 2026-12-07). A run
serving a person's own live turn may put what that person can read into a team
surface with no disclosure basis of its own, when that person is in the
surface's audience and can, right now, read every source the run used. They
could have pasted it there by hand. Who wrote the sources, how wide the
audience is and a model's reading of the request do not enter it.

- **Who is asking.** `liveRequesterOf` (`worker/src/run/execute/requester-authority.ts`):
  the person whose own turn is open on the run (`openRunRequestedReads`: an
  interactive human turn, read as that person, not a delegation), acting as
  themself and for no platform purpose. A schedule, a trigger, a channel-policy
  replay, ticket work and a delegated child have no live requester.
- **Delegated Outbox drafts.** Only prepare and revise can also use
  `delegatedDraftRequester`. The assignment must link the specialist or
  returning coordinator to the same person's original chat run. Check the
  captured identity, team, room, message authorship and manual trigger
  delivery before rechecking current access to every source and the Outbox.
  A temporary worker cannot use this proof, even under its parent's agent ID.
  Outside a job require the specialist's relationship or the original
  coordinator's own return, including a return from a temporary worker.
  Inside a job bind the acting run to its own active specialist invocation.
  A typed acceptance, button press and later owner turn all require the same
  approved setup. A lead or returned child cannot lend that approval.
  Verify the exact response and approved revision, its active specialist assignment,
  the explicit Outbox destination, its team audience and the requested draft
  operation. Mixed turns,
  replays and unrelated cards cannot use that proof.
  A deleted message or a revoked grant closes this path. The original
  requester can review the draft. The assignment confers no interactive turn,
  private sender grant or approval to send.
- **What needs releasing.** `teamAudienceBeyondTeamReadable`: every scope the
  team, its organisation and what every member may read (a public project, an
  ordinary public channel, a team-readable agent) do not imply. The team's own
  material needs nobody. On a team surface the Personal Assistant's own
  conversation stays its owner's and is not counted.
- **The release.** `resolveWriteRelease` reads the person's entitlements live
  (the run's human-authority admission, with its assurance resolver) and their
  disclosure viewer inside the run's team. They must hold the team scope (and
  the project's, on a project surface) and every scope that needs releasing.
  A private conversation is released when they are a current member of its
  channel, whoever wrote in it. Another team's or organisation's material
  never is.
- **The refusal.** Nobody asking, a person who cannot read a source, a person
  outside the surface's audience (the team, or the project), or an entitlement
  check that could not answer: nothing is written, and the refusal names the
  kind of source.
- **The record.** `releaseWrite` (and `assertWriteReleasable`, which throws
  its refusal) audits every release and refusal as
  `disclosure.write_release` (`outcome`, `reason`, the requester and the
  scopes), and returns silently when only the team's material was read.

**Where it applies.** Every write below decides on this rule. A surface's
handler asks `assertRunWriteReleasable` with its own audience (a project's,
`assertProjectWriteDestination` in `worker/src/run/pa-tools/ticket-context.ts`);
messages, shares and outsider sends are decided as their sections below say.

- **The Outbox** (`clients_message_prepare` and `clients_message_revise`,
  [source admission](../clients-outbox.md#agent-tools)).
- **Outreach batches** (`clients_batch_propose`, [outreach](../outreach.md)).
- **Tables** (`table_*` writes and an import's start,
  [team tables](../team-tables.md)). A project's table is read by that
  project's readers, so the person asking must read the project too; what the
  call reads itself (its filters' tables, an import's file) counts as read. A
  private room the call reads but the run had not is an ordinary source the
  person asking must be able to read, for the Personal Assistant as well.
- **Newsletters** (every newsletter write, [newsletter](../newsletter.md)).
- **Clients changes the team reads** (`clients_workspace_change`, CRM record,
  schema and profile writes, outreach and template management, an email
  account's settings, [CRM records](../clients-crm-records.md#agent-and-public-mcp-adapters)),
  and a next step with no project ([client next steps](../client-next-steps.md)).
- **Project surfaces**: a ticket, a comment, a checklist, a label, a file, a
  board or column, a folder name in a project space read by exactly the
  project's readers, and a client Task on a project. The audience is everyone
  who can open the project. What they already read needs nobody: the team's
  own material, the project itself, an agent every reader of the project (and
  of the ticket) can see, and host output launched in a public channel of the
  project. Anything else is released only to a person asking who can open the
  project and read it. The Personal Assistant's project writes count private
  conversation too: a board is not its owner's own conversation.
- **Document comments and notes** (`assertAnnotationReleasable`,
  `kb-comments.ts`) take a shared agent's private conversation only when the
  person asking can read the document and every source; with nobody asking
  they take none.
- **Project-operator writes**: a project, team, channel, board, column,
  label, space or trigger, and a workflow's install, trigger or run. Those
  that write into a project pass its destination as above.
- **Messages into another room** (`send_message`) and **shares**: the reply
  card's Share, a requested share in the run's own room and a reply built on
  posts shared into a room, below.
- **Sends to people outside the team** (`email_send`, `mailbox_send`,
  `clients_reply`, `social_comment_reply`), which then wait for their own
  approval, below.

At the pre-dispatch gate (`blocksPrivateConversationWrite`,
`private-conversation-write-gate.ts`) a shared agent's private read leaves
the team surfaces to their handlers, and opens tickets, comments, notes,
operator writes and outsider sends only when the person asking reads every
source (`requesterReadsEverySource`). Operator reads stay open.
`workflow_create` and `workflow_update` stay closed whoever asks: a workflow
is the organisation's catalogue, read by its owners and admins across teams,
and requester authority stops at the team.

**What it does not decide.** A destination that keeps the run's basis (a
reply, a document version, a DeepWater brief and its report) filters its own
readers and needs no release. DeepWater, a personal MCP account, the browser,
a wireframe package edit and a published document body's share still compare
authors ([lineage](private-conversation-lineage.md#where-a-private-conversations-material-may-go)).
`schedule_task`, memory save, todo templates and `kb_publish_request` keep
their own rules ([lineage](private-conversation-lineage.md)).

The Postgres proofs are
`worker/test/db/requester-authority.test.ts` (the Outbox),
`worker/test/db/requester-authority-team-surfaces.test.ts` (the other team
surfaces, a project's table among them),
`worker/test/db/requester-authority-messages.test.ts` (rooms, shares and
outsider sends), `worker/test/db/project-write-recall.test.ts` (project
writes and document comments) and
`api/test/disclosure-grants-service.test.ts` (the reply card's Share).

### Messages into another room

`send_message` stamps its post with whatever the run read that the
destination room does not imply, as before. The post is then shared into
that room, with the reply card's one-message grant made in the post's own
write, when the person asking reads the room (a member, or a member of its
team for an ordinary public channel: `destination.channelId`) and can read
every source, private conversations included, the Personal Assistant's own
too (`releaseWrite` in `worker/src/run/pa-tools/message-delivery.ts`).
Otherwise the post stays stamped and withheld there. No model reads the
request, and the decision is audited like any other. The grant is read like
every grant ([shares and grants](#shares-and-grants)): the room reads the post
while its granter can still read every source, private conversations
included, and no longer once they cannot or the post is edited.

### Shares and grants

A one-message disclosure grant (the reply card's **Share this reply**, or the
grant a `send_message` makes in its own write) lifts a reply built on private
conversation while its granter, at read time, holds every scope of the reply
and every conversation it was built from (`resolveGrantPolicies` and
`disclosureLineageScopes`, `packages/runtime/src/disclosure-access.ts`). Who
wrote there does not enter it, an unknown author included. A granter who
leaves one of those conversations stops lifting the reply on the next read;
a grant by somebody who never could read it never lifted anything. The card
offers Share to a person who reads the reply on their own entitlement and
every conversation behind it (`viewerMayShareDisclosure`), and
`grantMessageDisclosure` refuses anybody else. Unchanged: an edit revokes the
grant, a standing grant never covers private lineage, and a private channel
in the reply's basis with no recorded source is never lifted or shared.

In the run's own room the same holds without a grant: a reply the person
asking fetched in their own turn is the room's own content when they can open
every scope of it and read every private conversation behind it (rule 4,
`roomShareOf` in `worker/src/run/execute/agent-message.ts`), and a reply built
only on posts shared into the room is shared by whoever shared them all. The
proofs are `packages/runtime/test/disclosure-access.test.ts`,
`api/test/disclosure-grants-service.test.ts` and the pipeline case in
`worker/test/db/requester-authority-messages.test.ts`.

### Sends to people outside the team

`email_send`, `mailbox_send`, `clients_reply` and `social_comment_reply` are
closed by a private source in a shared agent's run unless the person asking
can read every source right now (`requesterReadsEverySource`, passed to
`blocksPrivateConversationWrite`). Who wrote the private words does not
matter. An open send then meets its own approval exactly as before
(the mailbox's steward or owner, the customer channel's approver, the Page's
manager); none of those gates lets a live person's run send without a
person's Send. That approver reads the draft, and may be somebody other than
the person asking.

**The accepted risk.** A live requester's run can put anything that person can
read onto a team surface, so content in the run's window can steer the model
into copying their private material there. Outsider sends still need their own
approval, automatic recall stays limited to the room, and every release is
audited.

### Not yet decided

- **Document comments and notes** check a shared agent's private
  conversation only. Other restricted sources still enter a comment
  unchecked, and checking the document's whole audience would refuse
  unattended comment runs such as document triggers.
- **Operator writes that run later or reach further** (`agent_trigger_create`
  and `agent_trigger_update`, `workflow_install`, `workflow_trigger_create`,
  `workflow_run`, `team_create`) open for a person asking who reads every
  source, but no handler checks where what they make lands.
- **The Personal Assistant's own conversation** now counts toward the
  release of `clients_workspace_change` and `clients_tasks`.
- **A public room of the team** is the team's material, so what a run read
  there may go onto any project board in the team with nobody asking.
- **Delegated children and worker continuations** do not carry the person
  asking, and DeepWater, a personal MCP account and the browser do not use
  requester authority yet.
- **A published document body's share** with its project still needs the
  one author of any private conversation behind it
  ([document body sharing](../document-body-sharing.md)), while a reply's
  share needs only a reader of it.
