# Live verification

The HTTPS target belongs to **Project → Settings → Live verification**. A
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
and identify the writer. An agent that wrote or owns the ticket's implementation
cannot verify it. The tester reads `ticket_evals_read`, runs `ticket_verify_live`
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
  repository’s compare endpoint to verify ancestry. Forgejo’s signed sender
  does not supply a read credential. The scoped publisher token belongs to
  dedicated writer workspaces and is unavailable to standalone tickets. For
  Forgejo, a signed-in administrator records the merged PR URL and full SHA
  on the ticket. The recording stores the person and time. It does not return
  deploy evidence. Nessie requires an exact match from the deployed API as
  well as passing live Evals. This path works without an AgentTicketWork.
- Compose copies the revision from the deployed image. The API returns it
  in the X-Nessie-Source-Revision header. A pinned HTTPS probe checks that
  value. Every HTTP Eval checks the revision on its own response.
- Existing ticket Evals hold the declaration. The ticket holds its current
  proof and activity retains finished observations. Project settings and
  Eval edits invalidate stale proof. The normal status and placement writes
  have a database guard. The existing work reminder wakes the CTO and writer
  when a flow fails.
- The sandbox API redeems a short-lived scoped challenge in the deployed
  instance. It checks the revision, team, project, designated board and
  exact Eval. Creation, readback, archival and the receipt share one
  transaction. The sandbox ticket check requires the verifier and deployed
  API to use the same Nessie database. Targets backed by a different database
  can use read-only checks and observed flows.
- Scheduler deliveries already distinguish an occurrence from its retries.
  Their terminal writes maintain the streak. The pause and alert enqueue
  share a transaction. The Triggers UI and paired MCP use the same record.
  The new scoped trigger get tool supplies a direct doorway to that record.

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
