# Independent run admission

Apply the admission migrations as part of the server upgrade. The database
sets the cutoff when the queue and task-attempt write fences are installed.
Already committed work keeps its persisted launch evidence. Drain old API
writers and worker executors during the switch so they finish in-flight
transactions before the fence is applied. Bring the upgraded API and worker
back together. A writer on the previous release cannot mint a new execution
job or task-set attempt after the fence.

The current writers use a one-use permit tied to the physical run and its
write path. The permit is consumed in the same transaction as the execution
job or direct attempt. Recovery requires fresh permission to insert a job
for the same run. Compare mode records denials and grants permits for
observation on the current release. Compare admissions cannot authorize
descendants. Set `NESSIE_INDEPENDENT_RUN_ADMISSION_MODE=compare` only during
an explicit comparison. Restart all writers to return to enforcement.

Run the `@nessie/db` suite through Builderella with a migrated isolated
Postgres database. The focused admission regressions cover direct writes,
ordinary chat ingress, old queue evidence, same-team causal lineage and
generation changes to earlier contributors in a drained batch. A child inherits the
delivery IDs of its admitted parent. Pausing that rule also stops unstarted
descendants of a specialist, handoff or workflow, including later retries.

## Where to trace a start

| Action | Evidence to follow | Where to look |
| --- | --- | --- |
| A person assigns a project ticket to an agent | The assignment event identifies the editor and assignment revision. A matching standing rule records the delivery that starts work. | Open the ticket to see the assignee, the bound rule and work history. Pause or remove that rule in Triggers, reopen the ticket, and check the name and reason alongside the red ×. |
| Mail arrives in a connected private or team inbox | Each eligible reader has a delivery. The right to send a customer reply is checked for the inbound turn across Clients and saved watches. | Open the account’s **Incoming mail actions** for readers and folder overrides. Open the customer conversation for the reply and human takeover. Check both an owner and a team member who cannot read that mailbox. |
| A schedule, webhook, document change or other configured event fires | The source occurrence, rule and delivery identify the work. Resuming a paused rule applies to future occurrences. | Open the rule’s delivery history. Follow **Started by** from the run where the reader has access. |
| A person starts a to-do, workflow, task set, Computer job, specialist design draft, Project Manager brief, mailbox dispatch or integration handoff | A private one-time trigger records the actor, team and subject. A separate, intentional start has its own receipt. | Use the original button or API. A workflow run has a **Private manual start** link. A conversation run exposes its evidence under **Thought process → Started by**. See [manual start deliveries](manual-start-deliveries.md). |
| An agent delegates, hands work to a peer, runs a workflow step or resumes interrupted work | Follow the immediate parent or controller back to its originating delivery or chat. A batch retains every admitted input. | Inspect the run or specialist’s job detail. Compare the receipt IDs before and after retrying or draining a busy thread. |
| A person sends an ordinary message in a chat or channel | The authenticated message and its orchestration record authorize the turn. | Send a follow-up in the same conversation after a one-shot fires. The one-shot still has a single delivery. |

## Admission latency

To measure the database decision, admit a fresh interval-trigger delivery and
run in one transaction. Time only `assertRunAdmission`, after creating both
rows. Alternate PostgreSQL session JIT on and off so the measured difference
does not depend on the order of the samples.

On an isolated PostgreSQL 16 database on Maxis, three admissions with JIT on
took 8.7–11.3 seconds before the query was split. With the bounded database
functions they took 7.8–18.6 milliseconds. The same three admissions with
session JIT off took 5.8–9.7 milliseconds after the change. The functions set
JIT locally. Other database queries keep their existing settings. These timings
cover one scheduled recipient and exclude queue wait, inference and delivery.

On revision `ccfa2fd812`, an isolated PostgreSQL 16 run on umac alternated
human chat and single-recipient interval starts. After two warm-up pairs,
30 fresh runs per source gave the following admission times in milliseconds.

| Source | Median | 95th percentile |
| --- | ---: | ---: |
| Human chat | 41.1 | 46.4 |
| Interval trigger | 42.5 | 54.6 |

The timer began after the source and run were written and stopped when
`assertRunAdmission` returned. The chat fixture used a persisted message and
orchestration job. The interval fixture used a delivered occurrence. An end-to-end
latency comparison needs source matching, queue wait and time to first reply as
well. For a multi-reader inbox, count model usage per admitted reader and
customer sends per inbound turn.
