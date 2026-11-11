# Sponsored serial board research verification

Use a dedicated migrated PostgreSQL test database (including CI's `nessie_test`),
and export `DATABASE_URL`, `TZ=UTC` and `NESSIE_MODE=local`.
Run `pnpm exec turbo run test:board-research
--filter=@nessie/worker --filter=@nessie/api --concurrency=1`. The new database suites fail if the
URL is missing. They use original encrypted UOA custody and bounded upstream
HTTP, with no local identity/membership mirror. This covers overlapping claims,
truthful actors, unknown effects, dossier direct readback/null indexing,
explicit readiness, duplicate handoffs and serial next pickup.
The shared CRM fixture idempotently initializes its canonical public catalogue
entry and product link, preserving existing entries; it needs no prior suite or
out-of-band catalogue seed.
The full dossier case creates its own temporary filesystem store outside the
checkout, restores its environment and removes only that owned store afterward;
CI does not need to supply `NESSIE_STORAGE_LOCAL_PATH` for this journey.

Dossier edits and readiness resolve the exact saved version's source scopes
through the canonical selected-team reader, including an administrator's project
access without joining it. Private source audiences cannot be widened into the dossier.
Local recipient and source-receipt checks resolve those same exact cited scopes;
the host owner's original sign-in is tested separately from a still-valid sponsor.

API coverage adds truthful local fixture request/receipt dispatch, source changes at host pickup, native acceptance, lease renewal
and output, binding/epoch races, and independent binding-owner custody. Existing
personal-inference admission tests cover the shared source verifier regression.
Funding admission runs before an executor claim; it cannot deliver input. The
dispatch prepares authority again under the claimed token, and a released token
cannot consume that authority. The schemas package’s ordinary Turbo test gate
checks that every policy field is described. The existing ticket-work run journey also verifies
that an ordinary unsponsored run reaches its completed answer.

Run focused lint/typecheck/build for schemas, runtime, knowledge, team-admin,
worker, API, admin and web through Turbo, with concurrency one and heaps no
larger than 5120 MiB. The worker build is required for the embedded worker.
Run API trigger/CRM-picker tests and admin ticket-form tests affected by those
contracts. No native component changed.

For the visibly changed settings, use the existing real-component fixture via
`pnpm --filter @nessie/admin test:e2e:board-research`, with `CHROMIUM_PATH`, owned
free API/admin ports and `NESSIE_LOG_HISTORY_EVIDENCE_DIR` outside the checkout.
It enters through the Triggers panel’s Add a trigger yourself action and exercises default
off, incomplete choices, read-only classification, a transient authority hold,
a saved opt-in after retry and pause/resume at desktop 1280 and phone 390. Its
`--before` runner captures the actual base renderer through the same doorway. These bounded provider/fixture checks do not prove installed
local inference or production acceptance. See the
[authority and execution design](../plans/2026-11-10-serial-board-research.md).
