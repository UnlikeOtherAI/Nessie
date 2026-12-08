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
  material needs nobody. The Personal Assistant's own conversation stays its
  owner's and is not counted.
- **The release.** `resolveWriteRelease` reads the person's entitlements live
  (the run's human-authority admission, with its assurance resolver) and their
  disclosure viewer inside the run's team. They must hold the team scope and
  every scope that needs releasing. A private conversation is released when
  they are a current member of its channel, whoever wrote in it. Another
  team's or organisation's material never is.
- **The refusal.** Nobody asking, a person who cannot read a source, a person
  outside the team, or an entitlement check that could not answer: nothing is
  written, and the refusal names the kind of source.
- **The record.** `assertWriteReleasable` audits every release and refusal as
  `disclosure.write_release` (`outcome`, `reason`, the requester and the
  scopes), and returns silently when only the team's material was read.

**Where it applies.** Each surface's handler asks `assertRunWriteReleasable`
with its own audience; the private-conversation gate leaves these tools to it.

- The Outbox (`clients_message_prepare` and `clients_message_revise`,
  [source admission](../clients-outbox.md#agent-tools)).
- Outreach batches (`clients_batch_propose`, [outreach](../outreach.md)).
- Tables (`table_*` writes and an import's start,
  [team tables](../team-tables.md)). A project's table is read by that
  project's readers, so the person asking must read the project too; what the
  call reads itself (its filters' tables, an import's file) counts as read. A
  private room the call reads but the run had not is an ordinary source the
  person asking must be able to read, for the Personal Assistant as well.
- Newsletters (every newsletter write, [newsletter](../newsletter.md)).
- Clients changes the team reads (`clients_workspace_change`, CRM record,
  schema and profile writes, outreach and template management, an email
  account's settings, [CRM records](../clients-crm-records.md#agent-and-public-mcp-adapters)),
  and a next step with no project ([client next steps](../client-next-steps.md)).

Project writes (tickets, comments, a next step in a project) keep their
current rules until they move onto this module. The Postgres proofs are
`worker/test/db/requester-authority.test.ts` (the Outbox) and
`worker/test/db/requester-authority-team-surfaces.test.ts` (the other team
surfaces, a project's table among them).

**The accepted risk.** A live requester's run can put anything that person can
read onto a team surface, so content in the run's window can steer the model
into copying their private material there. Outsider sends still need their own
approval, automatic recall stays limited to the room, and every release is
audited.
