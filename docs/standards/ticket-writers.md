# Ticket coding sessions

Each work unit reserves one repository, branch, generation and writer session. Legacy writers without a unit stay exclusive across the ticket.
The configured model comes from the launch receipt. A started run with the matching run ID supplies
the last run's model. Missing effort stays unknown. A T3 thread can have no parent. The external
launch endpoint creates a top-level thread and cannot guarantee a separate child.

## Client tenancy and isolated writers

Use one Nessie team per client when stakeholders, billing or agents differ. Within an agency
team, separate each client's project, practices, agents' grants, repository credential and
sandbox. Restrict practice documents and examples to the project. Never put client material
in a shared team practice. Reserve a dedicated Computer account and Dev environment for
the client. Keep publishing, deployment, signing and protected-branch permissions elsewhere.

The [isolated Computer profile](executor-local-mcp.md#isolated-ticket-starts) is machine-only.
An operator provisions it outside prompts, tools and pages. People use the existing board ticket
and Dev Work. The ticket agent uses `coding_session_start` on its authorised Computer.
An isolated project has no stock T3 route. The external launch contract accepts worktree
options but cannot attest to confinement. A separate worktree, command allowlist or approval
prompt does not confine host reads. The ordinary non-isolated journey remains below.

Only a manual ticket inherits the project's sole verified repository. On import GitHub issue
nodes supply their immutable repository IDs. The first import pins the board source.
If the lookup fails, a refresh of the same issue from that source can fill a missing ID.
A pinned ID never changes. An isolated repository's reservation also covers imported
tickets in other projects, even without a webhook.
Missing identity, interrupted links and repositories replaced at the same slug prevent credential delivery. The setup
verification ticket ID identifies the webhook test. Other tickets need the same owning team
and project. Conflicting external board links, repository triggers, retained delivery receipts,
prior writer repositories or a second verified repository block credential delivery.
The Computer, its sibling Dev environments and repository are reserved across teams.
The broker rechecks its registered route, original targets, parent run and retained project
links when admitting and offering a queued launch. Opaque T3 labels alone cannot prove
repository identity. The API and worker must both mount the same operator-controlled
`NESSIE_TICKET_WORKSPACES_FILE`. Bind an exact T3 project and Computer to the verified
forge host and numeric ID. Add `t3EnvironmentId` for an opaque broker environment that
differs from the Dev environment UUID. Keep this file under trusted operator control.
The broker checks the original selection against the current verified webhook. Unknown
selections are refused in teams with an isolated project. Other teams, including those in
the same organisation, retain ordinary routing unless the selection reaches a reserved resource.
An existing worktree path cannot establish repository identity. Launch scope is retained
on the command receipt and rechecked before offer. Enrollment drains remote offers,
including unknown outcomes, until rejection or confirmed session closure. Legacy launches
require correlated delivery and thread evidence. Cancellation before the first offer
does not block enrollment when delivery evidence confirms the attempt stayed queued.
Unoffered work is rechecked before dispatch. Never register
an unmanaged copy of a client repository.

### Provision a project

1. Drain previous sessions, commands and writers, including any reviewer, before enrollment
   or rotation. Upgrade all API, worker and Computer replicas. Connect the repository webhook
   and verify it. Register the dedicated Dev environment and select its Computer.
   Each isolated project requires a separate bound Computer with exactly one root.
   Local unbound pairings cannot supply fresh session execution permits.
2. Follow the [Computer root contract](../../executor/docs/ticket-isolation.md). Use a
   dedicated credential-free OS account. Same-account processes outside the namespace
   can read keys and process data. Install the two fixed egress sockets. Use a dedicated
   clean clone on the issued ticket branch. Remove personal Git configuration.
   Review the named root, pin its configuration digest and restrict the ticket agent's
   machine access to it. Do not offer general host tools, personal credentials or access to
   untrusted users on the Computer. Isolated starts support Codex on Linux only.
3. Issue a short-lived fine-grained GitHub token, Forgejo token or SSH deploy key. Use a
   dedicated identity. At the forge verify the numeric repository ID, push to the assigned
   `nessie/<ticket>/<work>` branch, and refusal on other refs, protected branches, merge,
   bypass and administration. Test direct API access too. If the forge cannot enforce this
   policy for the credential, do not enroll it. Nessie cannot infer permissions from token
   bytes. Use a revocable, client-scoped model key too. Code inside the session can read
   both credentials, including through process environments. The operator's verification is an explicit trust boundary.
4. From a trusted deployment checkout with built workspace packages and the worker's normal
   configuration, pipe one JSON object from the secret manager to
   `pnpm --dir worker exec tsx scripts/provision-ticket-isolation.ts`. Never supply secrets in
   command arguments, tickets, files or shell history. Use the following fields.

| Fields | Values |
| --- | --- |
| `organizationId`, `teamId`, `projectId`, `machineId`, `environmentId` | IDs from the selected project and registered Computer |
| `revision`, `root`, `configDigest`, `publicKey` | Root isolation UUID, reviewed name, sha256 digest and SPKI public key |
| `host`, `repository`, `repositoryId`, `login` | Forge DNS name, owner/name, numeric ID as text, dedicated Git username |
| `kind`, `git`, `model` | github, forgejo or ssh, corresponding token or OpenSSH key, dedicated Codex API key |
| `verifiedPermissions` | `one-repository-ticket-branch-only-no-merge-or-admin` after step 3 |

The binding stores an opaque reference to an encrypted MCP secret. The Computer's public
key seals the contents to the reviewed profile before storage. Removing the secret or
environment leaves the project restricted. Rotate by draining, revoking at the issuer,
and repeating setup with a fresh UUID and key pair. Revoke immediately if a session or
Computer loses trust. Removing a grant cannot revoke a credential a process has already read.

## Operator setup

Drain old API and worker replicas before admitting work. Register the Computer and the developer's
T3 connection in the selected team. Give the ticket agent the reviewed ticket-thread grant.
With a verified repository webhook in the selected project, Nessie discovers matching projects and
models through the registered T3 connection. A stock launch needs no extra service or configuration file.
The ticket writer and native implementer share a reservation. A native reviewer can run while the
implementer stays open, including on another authorised Computer.

For independent publication, installed tool labels and explicit quota mappings, the operator can supply
a JSON array at `NESSIE_TICKET_WORKSPACES_FILE`. Each entry must pass `workspaceSchema` in the worker.
Use `quotaSources` to map provider instance IDs to allowance source keys where they differ. An unbound
account stays unknown. A shared account fingerprint carries exhaustion across Computers.

- Set `organizationId`, `teamId`, `projectId`, `machineId`, `environmentId`, `t3ProjectId` and a unique
  `revision` UUID. Change the revision when access or the installation changes.
- Supply the approved T3 provider instance IDs in `providers` and the verified toolchain labels in
  `installed`. Ticket discovery shows opaque choices for those providers only.
- Set `repository` with `host`, `provider` (forgejo or github), `repository` (owner/name), numeric
  `repositoryId` as a string, `base`, `draft` and the service account login in `publisher`.
  Set `ticketOrigin` to the HTTPS origin and `publisherTokenFile` to a separate worker-only secret mount.
  The publisher needs repository and branch reads plus PR creation. Keep personal credentials, remote
  URL credentials and webhook setup credentials out of both the writer and publisher.
- Set `isolation` to `dedicated_branch_only` **only after** the isolated account and host enforce the
  policy. The writer must have a clean checkout, no host administration or provisioning rights, no
  PR or merge permission, and push permission restricted to its issued `nessie/<ticket>/<work>` ref.
  Worktrees alone do not enforce OS or server permissions. This is a deployment prerequisite.
- For missing components, `dev_thread_provision` asks the Computer owner about one component and
  version. The existing one-time approval card pins the decision to that owner. Declining leaves
  setup unchanged. A private copy reaches the owner through their assistant if they cannot read the
  ticket channel. Only a person can decide. Approval resumes the saved operation and requests operator
  work. Verify the installation before updating inventory.

## Start, resume and publish

Use `dev_machines` to choose an approved target and an exact model and options. The ticket worker
checks current grants, placement, OS, required tool labels, availability, live models, load and slots.
A healthier equivalent Computer is suggested before a new start. Reselect it explicitly. Only approved
alternatives can follow confirmed exhaustion in the same selection cycle. An unknown reading proves
nothing about a provider's quota. The T3 workspace snapshot has the final say at launch.

After a lost launch reply, pass the key from `dev_machines` to `dev_thread_recover`. The worker
seals the original request until it has the T3 thread ID, then drops the sealed copy. A durable reservation and the original
remote request ID survive a worker restart. A different selection, registration, grant or work
generation cannot adopt an outcome. While a start or follow-up remains ambiguous, keep that writer.
A pause or disconnect retains its reservation. The worker retries cleanup after withdrawal and needs
confirmation that T3 has archived the thread and has no active run. For a lost reply it looks up the
saved title on the original connection and checks the project and issued branch. If identity is
ambiguous, keep the reservation. To retire a current writer, set `retire` on `dev_thread_interrupt`. A
thread that is still primary for another ticket stays protected. Use
`dev_thread_organize` for a linked session’s pin, snooze, settle or archive
actions, and `dev_thread_group` to assign, create or clear its group. Give the
exact `workUnitId` for work-unit sessions. Settle and archive stay blocked for an
active primary while its ticket is In progress or Review, even with `retire`.
Pass `retire: true` when settling or archiving a superseded session before Done.

Dev Machines only displays ticket writers. Use the authorised ticket tools to send a follow-up.
Nessie cannot revoke OS-level Git credentials on a person's Computer. Protect repository refs separately.
Older linked threads stay blocked until the original connection confirms archival.
Native starts use the Computer's command receipt and server-observed closure. A missing heartbeat
never releases a writer.

A host-confirmed refusal before work began permits a fresh selection. Once work begins,
a move to another Computer needs a released reservation, the same assignment, a confirmed PR and an
independent read of the published branch and head. The target checkout must already contain that
commit. T3 starts its isolated worktree from the exact SHA. The original PR marker follows the handoff.

After pushing, use `dev_thread_publish` with the session ID and full head SHA. The worker reads the
repository ID, branch, publisher and PR independently, including both refs, ticket and writer marker.
One transaction records the head and claims the POST. A definitive refusal allows a corrected request.
After dispatch, Nessie reads the same host to reconcile uncertainty. If the first response was lost,
repeat the same call. A changed head requires fresh verification and invalidates review.
Withdrawal can release the archived Computer if the publisher is removed. The unresolved publication
still blocks a second POST and the worker retries a read when the publisher returns. No tool here authorizes merge or deployment.


Forgejo 15.0.12 [routes](https://codeberg.org/forgejo/forgejo/src/tag/v15.0.12/routers/api/v1/api.go)
capture the head as a wildcard in both `/branches/*` and `/pulls/{base}/*`. Nessie encodes each
segment separately, preserving the slashes in `nessie/<ticket>/<work>`. It verifies the returned
head repository ID and ref, so a fork with a matching branch name cannot supply the receipt.

When the delivery policy requires review, `dev_thread_review` starts an independent T3 worktree at
the verified head and asks for review only. Poll with the same head. Nessie checks the reviewer's
thread, run, policy, model and verdict before saving the receipt. The review instructions
alone do not enforce filesystem permissions. A repair push invalidates
the review. The delivery gate accepts a current native or T3 review receipt.

## Linked builds

[Builderella revision bindings](../testing/builderella-builds.md#ticket-revision-bindings-and-trusted-checks)
name the writer, work, assignment and generation, repository and exact published
head. The controller proves the attempt result and snapshot identity. A deployment
operator supplies the independently verified source binding and check policy.
Writer runs cannot add either. Dev Work shows earlier revision receipts for
investigation. The forge's delivery checks and approval remain independent.

## Session access and waiting sessions

Nobody watches a ticket session, so writers and reviewers start with full access. The access its
owner gave the T3 connection is the limit. If T3 refuses full access before the launch, Nessie
starts the session with approval required. A person can change the mode in T3 Code
later without ending the reservation.

A session that stops for an approval wakes the ticket agent. No agent can approve in T3 Code. For ordinary
work the agent retires the session and starts it again, otherwise it names the call to the
person who can approve it. The sweep reads the session every ten seconds and logs the reason if a read fails.

A run that read a session's log can correct or replace that session. The log counts as output of the
channel the ticket work runs in, so this holds when that is a public channel of the ticket's project.
In any other channel the start or message is refused.

## One session per ticket

A ticket, or each of its work units, has one session from the first line of code to the merge. The ticket agent
drives it with `dev_thread_send`: fix this, test that, launch a reviewer as your own subagent and fix what it
finds. It then reads the session to check that the step happened. `dev_thread_review` opens a separate review
thread and is only for a project with a delivery reviewer or a review that a workflow asked for.

A session that was stopped is replaced, never doubled. The replacement continues in the stopped session's
worktree and branch on the same Computer, is told that unfinished work may be there, and takes over its pull
request. If the person removed that worktree, T3 gets a fresh one from the base branch.

The first message names the branch Nessie made for the ticket, because only that branch is reviewed and published.
If a session switches to another one, reading it returns a `notice` with both names and `dev_thread_send` still
works, so the ticket agent can send it back. Review and publishing are refused until then.

Editing the trigger's instructions, or the same person signing in again, leaves running sessions alone. A change
to what the trigger may do (its agent, channel, project, board, pickup or end rules, limits or model
subscription), a revoked tool grant or a disabled trigger stops them.

## Coordinated specialist turns

For an agreed UI or backend ticket, the CTO can start an idle reserved writer
with the corresponding coordination option. The assigned Nessie work run
owns the coordination. A saved Fable specialist supplies one complete HTML
mockup for UI work. A different developer works in the reserved T3 thread.
Backend work starts with the architect. The CTO reads sourced research,
resolves conflicts and approves the design, architectural questions and tester
cases in the ticket work conversation. Only approved contributions enter the
writer's queue, in that order. Results go back through the saved specialist
assignment and retain the original disclosure rules.

Use `dev_thread_coordinate` to check the queue and examine results. A separate
classifier reviews only new T3 user-input requests. A database claim prevents
duplicate classification across pollers. A failed classification gets one
delayed retry before the request goes to a person. Only a high-confidence
engineering verdict allows `question` and `decide`. The coordinator answers
from the approved brief or uses `escalate` to ask the ticket owner. Both paths
require a read of that question in the current run and recheck the pending
request, turn and content digest. Approvals, secrets,
spending and scope changes go to a person without waking the coordinator.

Ticket activity shows request status and omits the associated question tool activity.
All ticket-linked launches and sends require sources shareable with the ticket's
project audience. Transcript entries require evidence that the outgoing turn
passed that check. When a brief, instruction or answer uses a specialist
result, declare its `sourceDelegationId` in `sourceDelegationIds`. Declare
an empty set for messages that use no specialist result. Nessie verifies the
CTO read each cited result in this assignment and checks current grants
through any derived specialist result before release and delivery.
The existing Dev and ticket views show the same reservation through a process restart.
Fable stays reserved for design when selecting a writer in T3 or native coding sessions.

The request sweep reconciles the writer's claimed turn before admitting
another. A stopped queue stays stopped. Retirement releases its reservation
after T3 confirms archival and no active run. A model change request may be
recorded after a turn ends. The current Nessie transport defers the change and
retains the same writer and original model receipt.

## Workflow work units

The reservation transaction checks the active ticket assignment and matches
the run, selected team, canonical host and numeric repository ID, workspace
and issued branch. Each unit uses the ref nessie/<ticket>/<unit>. The partial
unique indexes protect both the unit and repository branch across all tickets.
Read-only reviewers do not reserve writer slots. A unitless reservation,
including an ambiguous older launch, blocks every new unit of its ticket.
Neither a new head nor a review request releases a writer. Return changes
to its existing session and keep the independent publication and archive
checks in force through Done. For a work unit, a legacy trigger's earlier
end column cannot retire the writer. A Done column ends the assignment and
the ordinary reconciliation sweep verifies archival before release. Explicit
withdrawal, revoked access and archival still stop work.

## Workflow requests and evidence

A v2 writer request belongs to the ticket assignment and the responsible person on the pinned installation. Each work unit has its own branch and a stable request key. The worker wakes the existing ticket agent. Only the ordinary ticket tools may start, recover or continue a session. A delivery receipt proves the wake, while the matching T3 turn proves completion. A change request sends a new turn to the original writer. A lost launch reply reuses its key and frozen selection.

Review slots use independent request IDs derived from the run, unit, visit, scenario, head and participant. The ticket agent supplies that ID to `dev_thread_review`. The worker checks the current assignment, policy and published head, then freezes the allowed model before launch. These reviews run on separate worktrees. They cannot substitute for a person's decision or overwrite the ticket delivery policy.

The repository feedback reader replaces CI observations for that exact generation and head. Partial observations withdraw previous CI success. A new head clears the unit's previous evidence. Resuming a run checks previously consumed results and reopens downstream decisions when their evidence changed.

For a staging readiness check, set `stagingVersionUrl` on the operator-approved dedicated workspace. It must be a public HTTPS address without credentials, a query string or a fragment. The worker reads at most 4 KiB of JSON without redirects. Return a full lowercase commit hash in `versionSha` and optionally a stable `deploymentId`. An unreadable or different version leaves the wait pending. The workflow cannot supply a URL or attest the result.

For a WorkUnit, publication claims, PR URLs, checks and delivery receipts belong
to the unit. The assignment remains the source of the ticket-wide hold. An
unresolved publication blocks another POST on that unit. Legacy unscoped
publications retain the ticket lock. Matching review requests use the unit,
generation and head, so a sibling push cannot rotate their identities.
