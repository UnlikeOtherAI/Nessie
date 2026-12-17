# Live verification

The HTTPS target belongs to **Project → Settings → Live verification**. Enter
the deployed API origin, for example `https://api.nessie.works`. The API must
return its source revision on `/api/health` and on the live Eval response. A
signed-in team owner or administrator manages these settings. A
project can designate a native test board in its selected team. Ticket Details
and Dev show the evidence. Waiting keeps the current board column.

Saving the first target opts the project in. Declaring a live Eval opts the
ticket in even before a target is set. Clearing the target leaves opted-in
tickets waiting for setup. Rehoming an opted-in project’s ticket carries its
obligation with it. Work with neither a project nor a ticket requirement
keeps the existing Done policy.

Declare live checks in Evals. The HTTP check needs an endpoint, expected
status and distinctive response text. A sandbox ticket check creates, reads
and archives a scratch ticket. An independent person or an assigned tester
agent records the actual outcome of an observed flow. Under **Merge record
and tester**, a signed-in administrator can assign a project agent to test
and identify the writer. For older mirrored tickets whose history omits the
original assignee, select the writer before assigning an agent tester. An agent
that wrote or owns the ticket's implementation cannot verify it. The tester
reads `ticket_evals_read`, runs `ticket_verify_live`
first to confirm the deployed SHA, executes the declared flows, then submits
their outcomes with that SHA. Nessie retains the testing agent and run on the
evidence. Where the declared flow requires a human click,
device or external credential, it can record that specific block. After the
person completes the step, use **Check again** and record the new outcome.
Live-blocked tickets stay open. A tick in the Eval list cannot provide a pass.

## Interface check

- Dev work follows AgentTicketWork and DevTicketWriter. The scoped GitHub
  connection reads the PR and records the merged SHA in the delivery receipt.
  The existing board source sweep can check deployment and use the same
  repository’s compare endpoint to verify ancestry. Forgejo's repository
  feedback read confirms the repository, published writer, PR state and merge
  SHA through its scoped publisher grant. For a standalone Forgejo ticket,
  set the repository URL in Project Settings. A signed-in team administrator
  records the merged PR URL in that repository and the full SHA. The ticket
  labels this evidence with the person who recorded it and says the host did
  not confirm it. A recorded merge applies only to standalone delivery and
  requires an exact deployed SHA. If the revision changes, redeploy that SHA
  or have a team owner or administrator record a replacement merged PR and
  return the ticket to Review for fresh Evals. Forgejo checks whether any
  history from the merged commit is missing from the deployed commit. GitHub
  checks ancestry through the repository compare endpoint.
- Compose copies the revision from the deployed image. The API returns it
  in the X-Nessie-Source-Revision header. A pinned HTTPS probe checks that
  value. Every HTTP Eval checks the revision on its own response. The source
  sweeps and **Check again** re-probe the deployed revision. Anyone with
  project edit access can run **Check again** without submitting observations.
  Moving a standalone ticket to **Done** also checks that the attested
  revision is still deployed. The ticket sweep
  also re-probes standalone proof without running its Evals. A rollout that
  cannot be tied to the merged delivery records a failure and wakes the
  writer. A qualifying newer revision needs fresh live Evals.
- Existing ticket Evals hold the declaration. The ticket holds its current
  proof and activity retains finished observations. Project settings and
  Eval edits invalidate stale proof, as do a new delivery, a changed merge,
  leaving Review for rework and reopening Done. Status and placement writes
  have a database guard. A failed check leaves the ticket in In progress and
  can be retried there. Existing work wakes through its work reminder. A
  standalone failure uses the saved authorization and an existing project
  room of the known writer to schedule the normal conversation reminder.
- The sandbox API redeems a short-lived scoped challenge in the deployed
  instance. It checks the revision, team, project, designated board and
  exact Eval. Creation, readback, archival and the receipt share one
  transaction. The sandbox ticket check requires the verifier and deployed
  API to use the same Nessie database. Targets backed by a different database
  can use read-only checks and observed flows.
- Scheduler deliveries already distinguish an occurrence from its retries.
  Their terminal writes maintain the streak. The pause and alert enqueue
  share a transaction. The Triggers UI and paired MCP use the same record.
  The scoped MCP index and workflow lookup require organisation management
  permission. A workflow alert waits durably in the queue when nobody in the
  selected team can currently receive it. Replay delivers a single bell alert.

## Separate post-deploy check

After deployment approval, use a disposable ticket and designated same-team
test board. Record the environment and the observed merge and deployed SHAs.
Declare a sandbox ticket Eval and a real feature HTTP check. Check that the
ticket stays in its column before verification, that the sandbox scratch
ticket is archived and that Done becomes available only after passing checks.
Set an incorrect expected result on a separate ticket and verify the move to
In progress, exact failure comment and existing wake. Complete a genuine
blocked flow through Check again. Archive the disposable test work.

Create a short recurring test trigger with an isolated target and deterministic
terminal failure. Let the scheduler fire three distinct occurrences, with one
queue retry. Check the count, safe error and one bell alert, and read the trigger
through MCP. Resume, observe a success and check the reset. Remove the disposable
schedule. Keep this deployment evidence separate from the pre-review database
tests.

## Follow-ups

- Check the lock order between scheduled delivery completion and Resume.
- Exercise the complete browser journey with an authenticated deployment.
- Localize automated evidence text displayed in translated interfaces.
- Keep secrets out of live Eval paths and observations. Structural redaction
  covers known credential formats and Authorization fields. It cannot
  recognize arbitrary free text or path segments as credentials.
