# Worker execution and local-model fences

These repairs use existing entry points: Batch jobs and Process with task set,
an agent's specialist assignments, Set goal, and Computer/local-model controls.
They add no screen or keyboard-only control. Replay identity, socket fencing
and capacity settlement are machine-only parts of those capabilities.

## Focused checks

On Maxis, install dependencies and generate Prisma from this revision, then
apply migrations to an exclusive test database. Export `DATABASE_URL` and
`TZ=UTC`. Run these sequentially against that database:

```text
pnpm exec turbo run test:execution-safety --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:task-sets --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:execution-safety --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:board-research --filter=@nessie/api --concurrency=1
```

The worker gate covers normalized names and canonical arguments through the
recorder/ledger composition, restored and missing checkpoint identities,
external catalogue open/search before and after goal binding, fresh task-set
origin capture and restart, and more than one sweep batch of held assignments
beside another tenant's healthy assignment. The sweep requires an exclusive
database; no other worker may consume the fixture's queue.

The API gate covers retained sockets after replacement/revocation, pongs without
heartbeats, attempt epochs, prompt-free settlement replay with deliberately
unreadable ciphertext, selected-team host controls and physical pause fanout.
Historical personal receipts and withdrawn CLI receipts retain their separate
settlement tests. The board-research gate exercises the updated epoch contract.

Run affected API/worker lint, typecheck and builds through Turbo, the Prisma
upgrade-path check, root migration/release-note/translation checks, and rebuild
the embedded worker before using the development API. No native input changes
belong to this server patch. The public Computer implementation has a separate
integration dependency: its claim response type must accept a settlement-only
`attempt: { attemptId }` when `dispatchFence` is null, bind the resource admission,
and confirm termination without invoking a model.

The English docs changed at `/docs/local-models#good-to-know` and
`/docs/agent-automations#good-to-know`. Check both at desktop and phone widths,
including under a non-English site header, then run the website lint/typecheck
and build. These prose changes do not require native packaging.

## Real flows still required

In a test install, create and finish a task set with a paired local processor
through Batch jobs. Repeat with original-authority revocation and recovery;
check that a new login cannot replace the original source. Exercise the actual
registered queue handler with UOA-backed original authority and the frame
channel/listener, including project-private input. Static injection checks do
not establish this flow.

Hold specialist authority unavailable, start a healthy assignment in another
tenant, then recover the same held work. Use a mock provider that emits reused
call IDs with changed tools/arguments and inspect the conversation's refused
receipt. Use Set goal with a reviewed program and confirm no external catalogue
request precedes the saved goal. In the selected team's Computer controls, try
model context, pause/resume, capacity and disconnect; the same owner's hidden
other-team host must not be writable. Confirm the on-screen controls are usable
without keyboard shortcuts. Use two API instances for old/new host connections
and verify both discarded frames and unextended leases.

These are required verification steps, not a record of passing results. The
candidate was prepared on Minis without dependencies, a database, browser or
native runtime; the coordinator records the actual Maxis revision and outcomes.
