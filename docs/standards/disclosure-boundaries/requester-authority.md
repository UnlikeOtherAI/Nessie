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
  replay, ticket work and a delegated child have nobody asking.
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
- **The record.** `assertWriteReleasable` audits every release and refusal as
  `disclosure.write_release` (`outcome`, `reason`, the requester and the
  scopes), and returns silently when only the team's material was read.

**Where it applies.** The Outbox (`clients_message_prepare` and
`clients_message_revise`, [source admission](../clients-outbox.md#agent-tools)).

Project surfaces. Every write into a project (a ticket, a comment, a
checklist, a label, a file, a board or column, a folder name in a project
space read by exactly the project's readers, a client Task on a project)
passes `assertProjectWriteDestination` (`worker/src/run/pa-tools/ticket-context.ts`),
whose audience is everyone who can open the project. What they already read
needs nobody: the team's own material as above, the project itself, an agent
every reader of the project (and of the ticket) can see, and host output
launched in a public channel of the project. Anything else is released only
to a person asking who can open the project and read it. The Personal
Assistant's project writes count private conversation too: a board is not its
owner's own conversation. Document comments and notes
(`assertAnnotationReleasable`, `kb-comments.ts`) take a shared agent's private
conversation only when the person asking can read the document and every
source; with nobody asking they take none. At the gate
(`blocksPrivateConversationWrite`), `ticket_create`, `ticket_update`, the
comment and note tools and every project-operator write (a project, team,
channel, board, column, label, space, trigger, or a workflow's install,
trigger or run; `workflow_create` and `workflow_update` stay closed with the
other unscoped sinks) open after a private read when the person asking reads
every source
(`requesterReadsEverySource`); operator reads stay open.

The other team surfaces (outreach batches, tables, newsletters, Clients
management) keep their current rules until each moves onto this module.

**The accepted risk.** A live requester's run can put anything that person can
read onto a team surface, so content in the run's window can steer the model
into copying their private material there. Outsider sends still need their own
approval, automatic recall stays limited to the room, and every release is
audited.
