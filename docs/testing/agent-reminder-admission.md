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
