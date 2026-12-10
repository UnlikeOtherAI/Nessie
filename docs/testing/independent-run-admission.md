# Independent run admission

In ordinary shared chat, selecting an agent in the composer addresses that
agent. Selecting only people keeps the exchange between people. A typed name
or an `@` string carries no recipient ID. For these messages, including
`nessie_channels_message_send`, the worker checks the original speaker's
current authority and room access before asking the engagement model which
room participant should respond. Each resulting run still needs its own
admitted delivery. The same source checks apply when an engagement job retries.

Apply the admission migrations as part of the server upgrade. The database
sets the cutoff when the queue and task-attempt write fences are installed.
Already committed work keeps its persisted launch evidence. The standard
deployment drains the old API and worker replicas before applying the write
fence. For a manual upgrade, stop both services before running migrations,
then start the upgraded pair. A writer on the previous release cannot mint a
new execution job or task-set attempt after the fence.

The current writers use a one-use permit tied to the physical run and its
write path. The permit is consumed in the same transaction as the execution
job or direct attempt. Recovery requires fresh permission to insert a job
for the same run. Compare mode records denials and grants queue permits for
observation on the current release. Compare mode and pre-cutoff queue evidence
carry no permission to start a worker or task-set processor. Physical execution
requires a current Trigger delivery and a verified local or UOA reference for
the responsible person. Existing runs with retained proof can resume under the
same occurrence. Set `NESSIE_INDEPENDENT_RUN_ADMISSION_MODE=compare` only during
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
| A person sends an ordinary message in a chat or channel | Each agent that starts work receives a private manual trigger for the authenticated message, selected team and agent presence. The delivery records the sender’s stable UOA subject on SSO installs. Pending messages retain their deliveries. A retry reuses the original occurrence. | Send a follow-up in the same conversation after a one-shot fires. The one-shot still has a single delivery. |

## Nested work and recovery

An independent specialist, peer handoff, workflow agent task or task-set item
receives a one-time Trigger. Its parent and root Trigger IDs are stored on that
Trigger. The admission receipt records the delivery, historical origin and
responsible subject. Hosted installations use the captured UOA subject. Local
installations use the local user ID. These references carry no read permission.
For explicit human starts, admission matches the subject saved by the delivery
to the current reference in its original organization and team. For a team-wide
manual trigger, the worker checks the original invoker against the original
agent and destination and rechecks the payer before protected child work.
A child of a voice-origin conversation records the chat delivery as its
parent and the voice session delivery as its root. Both remain contributors.

A configured channel follow-up records the speaker who invoked the rule.
Before a descendant acts, the worker checks that the saved rule owner can
still run the rule and read the kickoff’s sources. Customer service requests,
guest booking reviews and conversation reminders retain their admitted sponsor.
The worker rechecks each original grant at its own destination before dependent
work. Each child uses its own execution identity.

A checkpoint or goal continuation retains the source occurrence. A second
physical attempt of the same task-set item retains its occurrence and checks
the original execution authority. A workflow retry that keeps its controller
delivery also reuses the step's admitted child occurrence. For older steps,
the worker can identify the original child from its exact mailbox kickoff.
Restart creates a manual occurrence and
records the person who pressed Restart alongside the historical origin. A
source whose responsible human cannot be established cannot start nested work.
Existing completed records retain their original evidence.

An ordinary chat message can steer a run that is already working. Both offering
and claiming the steer require the conversation delivery and the current local
or UOA reference for the requester. An input whose proof changes between those
steps remains pending and adds no steer event or contributing delivery to the
run.

Inspect `IndependentRunAdmissionReceipt.nestedLineage` for the physical
Run. Compare its `deliveryId` with the Trigger delivery and follow
`parentTriggerId` and `rootTriggerId`. A task-set attempt also records the
Run ID used by the execution claim. The database fixture exercises a second
person restarting, substituted input, queue redelivery and withdrawal of a
contributing delivery. The task-set fixture checks the claimed Run and an
unadmitted controller. These fixtures exercise admission and claim boundaries.
They do not measure model output or resource API access.

## Queue admission latency

Time the full `enqueueRunExecution` call after the message, run and applicable
delivery exist. Use one isolated PostgreSQL database per revision, apply its
migrations, and alternate measurements across the two databases. Warm both
connections before collecting samples. Use a fresh run for each observation.
For chat, supply a human message and its recorded orchestration decision. For
a schedule, supply a current delivered occurrence.

On Maxis with PostgreSQL 16, four warm-up pairs and 30 measured runs per
source gave these times in milliseconds. The base was `c93455b79a` and the
trigger implementation was `ed4c2f70cb`.

| Source | Base median | Base p95 | With launch evidence, median | With launch evidence, p95 |
| --- | ---: | ---: | ---: | ---: |
| Human chat | 5.3 | 6.3 | 13.2 | 17.8 |
| Interval trigger | 5.7 | 7.2 | 15.6 | 21.1 |

The admission query resolves the room’s owning team once. This avoids compiling
repeated lookups with PostgreSQL JIT. The measurements include the queue write
and the admission receipt. To measure time to first reply, also include source
matching, queue wait and inference. For a multi-reader inbox, count model usage
per admitted reader and customer sends per inbound turn.

## Board read with paused assignment rules

On a 500-ticket board, time the board’s task list and ticket-work requests
together. Include tickets with saved rule IDs and older assignments whose
assignment time comes from their event history. Check the returned ticket IDs
and rule marks as well as the SQL query count.

On Maxis, 30 paired measurements compared the board before assignment marks
(`27c3e4211e`) with the implementation in `7179616418`. With the measured
rule paused, 400 tickets showed a mark. Median time was 54.7 ms, compared
with 48.3 ms on the base. The p95 was 75.1 ms, compared with 71.3 ms. The
two requests used 22 SQL queries, up from 20. A board whose tickets all had
saved rule IDs needed no assignment-event query. With the measured rule
active, p95 was 75.3 ms, compared with 77.0 ms on the base.
## Voice handoffs to chat

An accepted voice handoff binds the recipient's conversation Trigger to the
call's original `realtime_voice` delivery. The source is the voice route's
`voice.handoff` queue context and session ID. The message body and metadata
cannot select a parent. Each recipient delivery retains `parentDeliveryId`
and `parentTriggerId`; follow-up runs keep the voice delivery in their
contributor history after the orchestration job expires.

An ended call can finish work it already handed to chat. Device revocation,
loss of conversation access or withdrawal of the voice Trigger stops further
work. The worker checks the call's original human and selected team before
inference and checks the contributing voice sessions when a run resumes.
