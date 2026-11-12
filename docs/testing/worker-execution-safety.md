# Worker authority and operation replay

These repairs use Batch jobs, Process with task set, specialist assignments and
Set goal. They add no screen or keyboard-only control. Computer/local-model
controls, sockets, prompt delivery and settlement changes are excluded at the
user’s request. Existing local-model plumbing is unchanged.

## Focused checks

On Maxis, install dependencies and generate Prisma from this revision, then
apply migrations to an exclusive test database. Export `DATABASE_URL` and
`TZ=UTC`. Run these sequentially against that database:

```text
pnpm exec turbo run test:execution-safety --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:task-sets --filter=@nessie/worker --concurrency=1
```

The worker gate covers normalized names and canonical arguments through the
recorder/ledger composition, restored and missing checkpoint identities,
external catalogue open/search before and after goal binding, fresh task-set
origin capture and restart, and more than one sweep batch of held assignments
beside another tenant's healthy assignment. The sweep requires an exclusive
database; no other worker may consume the fixture's queue.

Run affected API/worker lint, typecheck and builds through Turbo, the Prisma
upgrade-path check, root migration/release-note/translation checks, and rebuild
the embedded worker before using the development API. No native inputs change in this integration.

The English docs changed at `/docs/agent-automations#good-to-know`. Check this section at desktop and phone widths,
including under a non-English site header, then run the website lint/typecheck
and build. These prose changes do not require native packaging.

## Real flows still required

In a test install, create and finish a task set with a configured provider
through Batch jobs. Repeat with original-authority revocation and recovery;
check that a new login cannot replace the original source. Exercise the actual
registered queue handler with UOA-backed original authority including project-private input. Static injection checks do
not establish this flow.

Hold specialist authority unavailable, start a healthy assignment in another
tenant, then recover the same held work. Use a mock provider that emits reused
call IDs with changed tools/arguments and inspect the conversation's refused
receipt. Use Set goal with a reviewed program and confirm no external catalogue
request precedes the saved goal. Confirm the on-screen Batch jobs and Set goal controls are usable without
keyboard shortcuts.

These are required verification steps, not a record of passing results. The
candidate was prepared on Minis without dependencies, a database, browser or
native runtime; the coordinator records the actual Maxis revision and outcomes.
