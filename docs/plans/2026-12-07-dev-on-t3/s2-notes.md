# S2 machine admission and placement

The selected team scopes each machine and ticket read. The Machines page calls
`GET /api/dev/machines`. Changes to a machine go through its
`/api/executors/:id/dev-settings` and `/api/executors/:id/dev-pause`
routes. The board edit check governs writes to `/api/dev/placement/:taskId`.
A pin persists even while its machine is offline or at capacity.

## Defaults and time

Existing machines are personal, both uses are enabled around the clock, and
team lending is off. Without an explicit limit the server allows one session
per four logical cores and one per 8 GiB of total RAM, taking the smaller
number and clamping it to 1–64. Missing hardware facts give one slot. Stable
hardware facts from the last signed report can set the default after its
instantaneous load has gone stale.

The admission core uses the existing zoned weekly intervals. The end of an
interval belongs to the following period. Represent nights and weekends with
the complement of the listed working hours. The working-hours schema accepts
one same-day interval per weekday. An active Dev pause, the owner's local
pause, and the computer's Turned off status have separate refusal codes.

## Capacity and monitor reads

The command delivery transaction locks the executor row before counting native
sessions and reserving a slot for the command. Retries of one offered command
exclude that command's own reservation. A successful receipt associates the
slot with the session ID. Its live host row then supplies the count. A
confirmed refusal releases the reservation. An unknown outcome keeps the slot
until reconciled. The same count includes one receipt per linked T3 launch in starting, working, waiting or unknown state. Replaying its request excludes that receipt from the slot check. Idle, closed (including settled or archived) and failed links release the slot. Follow-up work on an idle link reserves capacity again. A failed read preserves the last observation. Elapsed time cannot establish that a remote turn stopped. The owner can restore the connection for a fresh read or remove the registration, which releases its charge and keeps the ticket history. Moving a registration to a different computer requires settling its live receipts first, so reassigning it cannot silently transfer a reservation to a full machine.

While displaying a computer's load, call `GET /api/executors/:id/monitor` on
entry and every five seconds while visible. That route renews the existing
15-second viewing lease. Refresh the machine list to get the next reading.
A capture older than 30 seconds, a heartbeat at least 60 seconds old, or an
offline machine yields null load. The overview does not expose individual
processes or account identifiers.

## Pause and grants

The machine pause stores the acting principal reference and its captured
authority. The response resolves a person's name through the live directory.
A timed pause ends at its stored deadline. An admitted pause queues interrupt
actions for managed turns. Later reports can enqueue interrupts for starts
already in flight. A new native session or a follow-up send checks the Dev
pause before delivery.

An agent can pause sends to its own session through its current coding binding.
The interrupt uses that run's existing coding toolset. Resume removes the
pause so the next turn can start. Machine-wide agent control currently
requires delegated human management authority and an explicit machine-specific
`dev.manage` grant. On the computer's Agents surface, send `manageDevWork: true`
alongside `state: "allowed"` to `PUT /api/executors/:executorId/agents`. Set
it to false to revoke management alone. Removing the assignment also revokes
management. Omission leaves the existing management choice in place.

## Focused verification

Run in the source worktree with locked dependencies and the executor submodule.
Set `DATABASE_URL` to a disposable migrated PostgreSQL database with pgvector.
On Minis, run these commands from the repository root.

```powershell
$env:TURBO_CONCURRENCY = '2'
pnpm prisma:generate
pnpm --filter @nessie/api exec prisma migrate deploy --schema prisma/schema.prisma
pnpm exec turbo run test:dev-machines --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=2 --no-daemon
pnpm exec turbo run typecheck --filter=@nessie/executor-manage --filter=@nessie/runtime --filter=@nessie/api --filter=@nessie/worker --concurrency=2 --no-daemon
pnpm exec turbo run lint --only --filter=@nessie/executor-manage --filter=@nessie/runtime --filter=@nessie/api --filter=@nessie/worker --concurrency=2 --no-daemon
```

Build execution and
scheduling belong to the system that starts builds. The server exposes build
admission for that caller. Placement and both launch paths use `pinned_elsewhere` for a different computer. An unassigned T3 environment can run an unconstrained ticket. A pin refuses it with `pinned_elsewhere`, and a platform requirement refuses it with `no_machine`. Active ticket runs count as team work. A verified interactive Personal Assistant turn counts as the pairing owner's work only when it acts for that owner.
The machine-list and placement contracts both cap results at 200 and have no
pagination. The older New session options contract names offline and owner
pause as `computer_offline` and `computer_paused`. That options screen can
refuse at its existing entitlement or lifecycle gate before reaching dispatch.
The native command outcome can carry all the Dev admission codes.

The UI needs to expose the explicit agent management option described above.
For agent controls it must also grant the corresponding worker builtin.
The management view includes `manageDevWork` on private agent assignments at `GET /api/executors/:id/access` and on the paged Agents tab roster. Removing the grant clears the flag. Development pauses preserve sessions. A T3 receipt and signed host reports deliver or retry the interrupt after fresh admission of the pause's captured authority. A failed delivery records a `dev_interrupt_pending` ticket event and leaves the receipt eligible for retry after the one-minute claim. An unresolved launch also shows a pending interrupt. Recording its thread ID makes it eligible immediately. The key includes the pause and the turn so replica retries address the same operation.


## What ran on Minis

The PostgreSQL tests exercised the native delivery transaction with two
commands competing for one slot. One received an envelope and the other
received `slots_full`. The tests also exercised an actual interrupt offer,
the management grant and its removal, personal work privacy and team
administrator rights. Removing the management check let a use-only viewer edit
the settings and made the authority test fail (exit 1). Restoring the check
passed the same test. An agent could pause its own bound session and received
a refusal for another agent’s session. The HTTP tests covered an owner, a board reader and
a different selected team.

Against a loopback Fastify listener with a fixture identity, the owner
changed a personal machine to team, set its limit to two, pinned a ticket,
paused the machine and resumed it. The placement view reported a platform
mismatch, the inventory reported `work_paused`, and resume returned HTTP 204.
Worker dispatch in a local fixture exercised all three builtins, including
denial for a use-only assignment and the capacity read's disclosure stamp.
A live model conversation and a physical computer stopping a running turn
remain integration checks.

## Wave 2 verification on Maxis

The combined gates ran 23 tests against a fresh PostgreSQL 16 database on
dictator. The mixed native/T3 race failed when the T3 executor lock was
removed. The machine-control authority test failed when the explicit
management-grant check was removed. Restoring each guard passed its test.

A loopback HTTP client read the grant after enabling it, after revocation
and after assignment removal. The use-only viewer received no management
roster. The HTTP ticket journey read the linked machine work, a paused
ticket and a later placement refusal. Thread launches and interrupts used
the T3 transport fixture. A live T3 sign-in and provider conversation remain
unverified.
