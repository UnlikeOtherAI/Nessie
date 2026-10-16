# Native voice authority

The owning surface remains the Personal Assistant call, reached through its
existing channel-header call control. This server change adds no UI. It keeps
the selected team as the data boundary and reuses the existing message reader
for top-level and handoff-thread assistant replies.

## Focused verification

After a separate runtime allocation, export an exclusive migrated
`DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring according to
[testing](../standards/testing.md), then run:

```text
pnpm exec turbo run test:voice-authority --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1
```

The task keeps normal `^build` prerequisites and disables result caching. API
uses the existing voice-device credential, reply-authority, enrolment route
table and direct UOA request authority tests, plus the focused credential
authority cases. Runtime covers upstream refusal classification; team-admin
covers live explicit team-list propagation. UOA responses are synthetic and
injected; this gate makes no live UOA, Gemini or Ledger provider claim.

The real-database fixture covers signed-in enrolment proof, missing/malformed
proof, legacy bound reprovisioning, original tuples across rotation and mutable
link drift, live role changes, selected/sibling/absent memberships, and unchanged
local pairing. The actual global hook and credential verifier are exercised
with synthetic authority verdicts: outage is 503 without credential revocation,
the same token recovers, and definite refusal is 401 without reaching the route.
The optional hook authority dependency defaults to the production authorizer;
the credential verifier and database are not stubbed in that case.

Credential fixtures allocate unique IDs, retain failed rows and print their
organisation, project, team, installation, session and user IDs. They disconnect
even if seeding/assertion/cleanup fails. Retain the raw failed-run log; never
delete failed fixtures to make a rerun pass. Successful cleanup touches only
that fixture's rows in one transaction, so cleanup failure rolls back earlier
deletions. The reply fixture asserts original identity and selected
team reach both existing disclosure lanes; it does not reimplement disclosure.

## Migration prerequisite

`20261014123000_voice_credential_subject/migration.sql` is restored byte-for-byte
from canonical commit `3da49f84883a7428ca97cc47429b82eb56136e0d`. It only adds
nullable JSONB `voice_device_credentials.uoa_identity`. No committed migration
is rewritten and no proof is backfilled from mutable account links. Existing
local credentials remain usable; legacy UOA-bound credentials require a new
signed-in provisioning request.

Before runtime acceptance, establish compatibility against the exact integrated
main migration history on an allocated isolated database: compare the migration
ledger/checksums, apply pending migrations with the normal deploy path, generate
the Prisma client, and verify schema/client compatibility and legacy-null
behaviour. Do not modify an existing migration, patch a database row or invent
proof to bypass an incompatibility. Report a duplicate column/checksum/history
conflict as a prerequisite for the parent to resolve.

## Allocated acceptance — 2026-10-16

Prepared from exact main `844aa5d5d3d868a1ef53a24a12f305ee02d7f8be` on
`fix/sol-audit-voice-authority-delivery-20261016`. Runtime verification held
source `f7683117b9b513d2107c47b3a6e2d70a79314244` and tree
`6bdf18b0a84fec2bd8bcff4b143450c641057389` unchanged throughout.

After explicit approval for one isolated database, the allocated run on MAXIS
created the previously absent `nessie_voice_authority_delivery_20261016` in
the existing capped Fedora `liveness-pg` container through the existing 55456
tunnel. Only the exact name check and creation used the minimum maintenance
connection. All migrations, verification and tests targeted the new database;
`DATABASE_ADMIN_URL` matched its isolated `DATABASE_URL`. The protected
605/606/611 databases and their retained failed rows were untouched.

Normal `pnpm --filter @nessie/api exec prisma migrate deploy --schema
prisma/schema.prisma` succeeded there. A read-only metadata transaction then
verified 617 source/ledger entries, matching checksums, zero missing/extra/
unfinished/duplicate entries, no foreign sessions, and nullable JSONB
`voice_device_credentials.uoa_identity`.

Before generation, all 18 owned generated-client files were copied outside
the worktree with a full path/length/SHA256 manifest and verified backup
hashes. `pnpm prisma:generate` ran once successfully. Both generated schema and
TypeScript payload expose the voice identity field. The new schema SHA256 is
`0a21e62d27e1b35377fc0416193532127e55e5410a99d2d2abf090d20fd75f3d`.

The focused command above passed, using serial JS files, `TZ=UTC`, the CI
deterministic hosted encryption ring, `TURBO_CONCURRENCY=1` and the 5120 MiB
heap cap. All three test tasks forced execution with no result cache:

| Package | Tests passed | Failed | Skipped/cancelled/todo |
| --- | ---: | ---: | ---: |
| runtime | 1 | 0 | 0 |
| team-admin | 6 | 0 | 0 |
| API | 32 | 0 | 0 |
| Total | 39 | 0 | 0 |

Turbo completed 38/38 focused-gate tasks; nine cache hits were normal build
prerequisites. The subsequent normal `pnpm exec turbo run typecheck
--filter=@nessie/api --concurrency=1` passed 36/36 tasks, with nine normal cache
hits. No prerequisite or cache rule was bypassed. No failure/retry/manual
fixture cleanup occurred. This focused run does not reuse the old broad
identity suite as acceptance evidence.

External evidence remains under
`C:\Users\ondre\.codex\audit-evidence\identity-readers-delivery-20261015`.
The `voice-runtime-f7683117b-*` summary, redacted stage logs, migration metadata,
client manifests, focused counts and artifact manifest record exact commands,
lengths and SHA256 values. The new database, both client versions, prior
read-only preflights and all earlier failure evidence are retained.
All-child release was recorded at `2026-10-16T07:07:40.8238532Z`; follow-up at
`2026-10-16T07:08:05.7185648Z` confirmed no owned processes remain and original
SSH 35564/50340 creation identities/listeners 55446/55456 are intact.

No package install, lint, browser/native/server execution or live
UOA/Gemini/Ledger provider operation ran. These tests use synthetic authority
responses and do not establish native runtime or production deployment
acceptance. The previously blocked UOA operation remains untouched.

The main message read-model/projectors, voice tools, voice-session and Ledger
client remain unchanged. The agent-credential hook remains unchanged. Runtime
request verbs remain unchanged. No profile mirror or unrelated identity work
is included.

In `mobile/modules/nessie-voice-call/ios/NessieVoiceApi.swift`,
`NessieVoiceApiError.isCredentialDead` (line 36, decision at line 38) treats HTTP
401 and `VOICE_CREDENTIAL_OUT_OF_SCOPE` as credential-dead. Its `postRaw`
(line 216, catch at line 220) and `sendRetrying` (line 232, catch at line 243)
refresh paths use that predicate. A 503 therefore remains an
ordinary HTTP error rather than forcing credential refresh. This is a source
contract check only, not native execution or evidence of automatic call retry.
No native build is needed for this server-only diff.
