# Ticket coding sessions

Dev Work and the board ticket display one writer's repository, branch, generation and T3 session.
The configured model comes from the launch receipt. A started run with the matching run ID supplies
the last run's model. Missing effort stays unknown. A T3 thread can have no parent. The external
launch endpoint creates a top-level thread and cannot guarantee a separate child.

## Operator setup

Drain old API and worker replicas before admitting work. Register the Computer and the developer's
T3 connection in the selected team. Give the ticket agent the reviewed ticket-thread grant.
The worker reads a JSON array at `NESSIE_TICKET_WORKSPACES_FILE`. An absent file setting provides no
launch targets. Every entry must pass `workspaceSchema` in the worker.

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
a shutdown receipt from the original host before release. Native starts use the daemon’s
command receipt. A missing heartbeat never releases a writer.

A host-confirmed refusal before work began permits a fresh selection. Once work begins,
a move to another Computer needs a released reservation, the same assignment, a confirmed PR and an
independent read of the published branch and head. The target checkout must already contain that
commit. T3 starts its isolated worktree from the exact SHA. The original PR marker follows the handoff.

After pushing, use `dev_thread_publish` with the session ID and full head SHA. The worker reads the
repository ID, branch, publisher and PR independently, including both refs, ticket and writer marker.
It saves the proposed head before claiming the POST. A definitive refusal allows a corrected request.
After dispatch, Nessie reads the same host to reconcile uncertainty. If the first response was lost,
repeat the same call. A changed head requires fresh verification and invalidates review.
An unresolved attempt stays reserved for investigation. No tool here authorizes merge or deployment.

## Original host and review

Set `NESSIE_TICKET_HOST_SOCKET` to the absolute path of the operator’s Unix socket. Only the
worker and trusted host supervisor should have access. Keep the supervisor available after Dev
registration removal. The worker has a client for this contract. A deployment needs a supervisor
that enforces it on each approved Computer. Standard T3 MCP alone cannot revoke Git access.

Each connection carries one newline-terminated JSON request and one response. The request is
`hostRequest` in [the worker](../../worker/src/run/dev-ticket-host.ts). It binds the Computer,
registration, instance, project, repository, branch, generation, assignment and both request IDs.
The response contains `binding`, the SHA-256 hex digest of the canonical request JSON, and a typed
`result`. Socket ownership supplies trust. The digest pairs a response with its exact request.

- **claim** grants exclusive isolated branch access for the launch ID. Repeating a claim must be
  idempotent. A fenced ID stays fenced permanently.
- **lookup** reads the launch ledger by the original T3 client request ID. Return the original
  thread ID or null. Never dispatch a start from this operation.
- **fence** prevents future starts or sends for the claim, disables queued work, stops the writer
  and revokes its branch credential. Acknowledge all four conditions before release. Confirm
  `noWork` only when the host proves no work happened. For an ambiguous PR creation, a supervisor
  with independent proof the POST never left the publisher can acknowledge
  `publicationNeverDispatched`. The worker also checks the repository for the original PR.
  A timeout or an absent PR alone leaves the writer reserved.
- **review** runs the ticket policy's provider and model in an independent, read-only checkout of
  the verified PR head. Use the review key for idempotency. Never provide a push credential. The
  worker checks the head with the forge before and after `dev_thread_review`, then saves the
  verdict in the ticket’s delivery receipt. A repair requires fresh publication and review.
  This receipt alone cannot move a ticket to Done or merge its PR.

Every completed send has a durable request key and message digest. Replaying an older key returns
its receipt without selecting that turn. Dev Work and the ticket worker show only local timeline
entries with matching authorised run receipts. Historical links without receipts show status only.
