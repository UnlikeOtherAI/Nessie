# Reminder wake admission

| Entry | Stored authority and run | Recheck |
| --- | --- | --- |
| Conversation `check_back_in` | The admitted authoring run supplies its original human sponsor. A successful tool call commits the reminder and a managed Trigger in the same transaction. | System conversations and runs speaking as a person cannot schedule this wake. Service-only work cannot set it. |
| Due conversation reminder | The scheduler consumes the original human grant and records one `agent.reminder` delivery. Its ID links the exact kickoff to the reminder, Trigger and parent run. The run acts as the agent. | The authoring run must have verified admission and current contributors. The sponsor, organization, owning team, room access and ordinary agent binding must match. The reminder lock and delivery dedupe key protect replay. |
| Busy conversation | The pending marker retains the kickoff, Trigger, delivery and parent. It drains alone. | The database checks the delivery and retained contributors when draining. The worker rechecks the original sponsor before protected execution and checks current authority again when consuming it at an effect. |
| Legacy or service-only reminder | Its pending row retains the original history for inspection. | The sweep requires a managed Trigger created at authoring and an exact human origin. It cannot adopt a later human or synthesize a missed occurrence. |
| Ticket reminder | The ticket work record retains its board Trigger and original authorizer. The delivery uses source `reminder` and dedupes on `reminder:<id>`. | The existing ticket seam consumes original owner and board permission, checks work policy, and gives failed deliveries to its retry poller. Parked and ended work does not wake. |

Run the focused fixtures with an isolated migrated database and the normal worker
dependencies built.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test --test-concurrency=1 test/db/ticket-work-reminders.test.ts test/human-authority.test.ts
```

The database fixture calls the registered tool and runs the due sweep. It inspects
the resulting run, execution job and delivery after both direct and busy-room wakes. It revokes team membership
before draining and observes zero runs for the denied delivery. It also exercises
replay, lost room binding, service-only authoring, historical rows without the
standing Trigger, and the separate ticket wake. Worker admission in these tests
uses the fixture installation's actual local member records. These fixtures do
not use an external model or hosted identity provider.

## Paired protected reads

Use a fresh PostgreSQL database on loopback with a name starting with
`reminder_`. Apply the tracked migrations and build the normal API and worker
dependencies. Run from the repository root with that disposable database's
`DATABASE_URL` set. The stripped environment keeps developer credentials and
model configuration out of the process. The preload confines Node transport
to loopback before the API and worker modules load.

```sh
env -i HOME="$HOME" PATH="$PATH" DATABASE_URL="$DATABASE_URL" \
  NODE_OPTIONS="--require=$PWD/scripts/agent-permissions/loopback-only.cjs" \
  node --import tsx --test --test-concurrency=1 \
  api/test/conversation-reminder-protected.eval.ts \
  api/test/ticket-reminder-protected.eval.ts
```

The conversation fixture runs the registered `check_back_in` tool, sweeps the
due reminder, then executes its actual queue job. It compares authenticated
document GET responses with `kb_page_read` tool results recorded at the
loopback model sink. It also revokes the sponsor's team membership and checks
that the due reminder settles with zero new jobs or occurrences.

The ticket fixture starts work through a board move and delivers its reminder
through the work record's original Trigger. It compares authenticated
ticket GET responses with the claimant's `ticket_read` results for its assigned
ticket and a protected ticket in another project of the selected team. The
allowed ticket's detail changes after the wake was queued, so the sink must
observe the current body from the tool.

The authenticated API actor is the fixture human. The queued worker acts as the
distinct team agent and retains that human as sponsor. These are two separate
authorization observations. They do not establish a REST credential for the
team agent. Both fixtures emit a JSON section receipt. Keep raw captures
under ignored evidence directories.

### Qualification on Minis

At `eaafeae2f76e359ca38417e16c1ef96e1d3287af`, the conversation API returned
200 and 403, and the ticket API returned 200 and 404. Both queued workers
returned the permitted body and refused the restricted read. Four loopback
provider requests were observed per admitted worker run, with no restricted
body sent to the model. All 14 registered reminder and authority cases passed.
The SHA-256 of the two raw section receipts in `sections.ndjson` was
`a9eb52aae96e6a651cdd3e1bfa134396604122e935431f246791c0a6150b2f38`.
The capture preloaded the guard from
`83f138dfd54c96ff0b25ff710c9e858110d99911`.
