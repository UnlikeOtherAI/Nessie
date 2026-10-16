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

## First read-only preflight: client mismatch and unavailable connection

Parent reviewed the clean pushed f7683117b9/tree6bdf18b0a freeze and allocated
only a read-only prerequisite check after combined MAXIS/Fedora capacity.
The owned generated schema and TypeScript credential payload lack uoaIdentity;
the source contains the nullable field. No client generation ran.
The generated schema retains SHA256
EA7936294290FD5B60B4D18BE099D8022BE11B3CA03D2451CF82FF3ED851BF40;
source schema is045D938F7F1A4D73C4C4D7098EF2D400B0DE366C5EBED115EF4ABA4346747DBE.

No database URL was resident. Established configuration required SSH credential
retrieval outside that first allocation, so it was not sourced and no database
connection opened. Database migration history, exclusivity and column metadata
remain unverified by that attempt. No repair, generation or test was attempted.

Parent independently matched these redacted artifacts under
C:/Users/ondre/.codex/audit-evidence/identity-readers-delivery-20261015/:

| Artifact (voice-preflight-f7683117b-) | Bytes | SHA256 |
| --- | ---: | --- |
| baseline.json | 122002 | 60630B0C20A524C6D069203133FB06ECF37D8DC925B1E111BD4CEE7FB768477D |
| result.json | 1939 | 1F89F91134AFD7A6AC375907BE234D1F7E9290EA0189ED34270FBA470968BDE2 |
| release.json | 1201 | 4FAAD65735BC532624389AD15AC85881B5E0E9F52923CE9A373F31E8701F905C |
| release-followup.json | 868 | 7F724E536A129607EAAC930D465956352C32A335915821C91918C38BFB08EA63 |

ALL-CHILD release at02:51:16.8252931Z and follow-up02:51:31.2940207Z confirmed
wrappers43836/62868 gone and owned remaining empty. Original SSH35564/50340
creation identities and listeners55446/55456 were preserved. The allocation ended.

## Separate read-only database metadata allocation

Fresh combined capacity at02:52:57-58Z showed MAXIS25.75GiB free/CPU4% and
Fedora9491MiB available/5794MiB free swap, zero pressure and100% sampled idle.
Parent authorized one narrow ephemeral in-memory read of the existing container
database credential, solely for the existing isolated documents-delivery database
through its existing55456 tunnel. No configuration script is sourced and no secret
is printed, persisted or sent. The known generated-client mismatch is not repeated.
New start acknowledgment at02:54:13.9017952Z confirms exact frozen source, clean
pushed tree, prior wrappers gone, no old owned roots and original tunnels intact.
The allocation permits only read-only migration-ledger/checksum, column and session
metadata. It completed with a verified mismatch and no repair, migration,
generation, build, test or provider operation.

At02:55:43.186Z current_database was the intended isolated database and
transaction_read_only was on. Foreign sessions were zero. All605 existing
migration checksums match the frozen source, with no extras, checksum differences,
unfinished records or duplicates. The source contains617 migrations; twelve are
missing, including the voice provenance migration and eleven already-main
Clients migrations. The exact voice column is absent. Full migration names and
checksums are retained in the raw/comparison artifacts; no product rows or migration
logs were read. Exit1 deliberately reports the mismatch; stderr was empty.
The previously established generated-client mismatch was not repeated.

Parent reviewed the twelve pending SQL files. They include one additive voice
column and existing-main Clients changes; one later Clients migration drops its
earlier inert preference table/column. No pending SQL was applied to a protected
database. The current restriction on new databases/migrations remains in force.

Parent independently matched all ten artifacts with prefix
voice-db-metadata-f7683117b in the same external evidence directory:

| Suffix | Bytes | SHA256 |
| --- | ---: | --- |
| .mjs | 5032 | CA060A3618A4CBCD954A25A28BF05AC342FCA98ABD944396B80A240DCA02DBD0 |
| -baseline.json | 121341 | 539E8F96795A2BB1400F18080DD9CAA6123944BA1434028B159A575A225D1ABF |
| -processes.json | 507 | 827FF0CB2113EDB1F8E74202213600048831710A758423E63EF82CD108B6B46E |
| -raw.json | 250983 | 5384F89DF37C991083CEFD890FD679D03015D09F6A2D0519D7B70592EAA9EF42 |
| -comparison.json | 2574 | 0767C7CEC8F4BE6E87992BC71500EFC04EC7E2FB4B71F2B7D573188A23069D48 |
| -result.json | 3068 | 96058137F106C91324BBCA0B466241AC713E357FDFC3B8C8D788A9A9559BBA38 |
| -stdout.log | 3069 | 5CC3674BD7EF44A71CB12E3D8476EE087EF33DCF69361731DA34564C6F331ECC |
| -stderr.log | 0 | E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855 |
| -release.json | 1540 | 43C307A4FC2FF78222E1844963EC6CEC6793AB88ABF191071B26B07F37437D9C |
| -release-followup.json | 883 | D68FAF11330678036AD8F99803947505F9159C38E45456A5AFC2874018D08706 |

ALL-CHILD release02:56:05.5803770Z and follow-up02:56:19.0099263Z confirm
baseline60192, metadata wrapper, one-shot SSH56120, node51224 and release18472
are gone; owned remaining is empty. Original SSH35564/50340 creation identities
and55446/55456 listeners are intact. Both database URL variables were removed
by the wrapper's finally block; no credentials were printed or persisted.

## Proposed isolated verification, awaiting the requested exception

This historical proposal was subsequently approved and completed in the
allocated acceptance above. The original pending scope is retained below.

The heartbeat explicitly says no new base database or migrations. To complete
N-40's database acceptance while preserving605/606/611 and every failed row,
the proposed exception is one new empty database,
nessie_voice_authority_delivery_20261016, on the existing capped liveness-pg
service. Check that the name is absent; never overwrite, reset or drop a database.
Apply the frozen revision's normal Prisma migrate-deploy path only to that new
database, then verify all617 migration identities/checksums and the nullable JSONB
voice field. No existing migration is rewritten and no provenance is backfilled.

After a fresh sole-owner allocation, preserve the old generated client and its
hash manifest outside the worktree, run normal pnpm prisma:generate once, verify
the new field, then run the focused serial gate above and normal API typecheck
with all prerequisites/cache intact. DATABASE_ADMIN_URL must match that same
new isolated DATABASE_URL. Stop on first failure, preserve rows/logs and release
all children. No live UOA/provider or native/browser execution is requested.
Required CI Upgrade Path remains the separate baseline-upgrade proof.

This is a concrete proposal, not allocation or approval. The Identity owner is
idle/released, the frozen delivery head is unchanged, and no new PR exists.

## Parent acceptance and delivery

Parent independently verified all 32 runtime artifacts by length/SHA256 and all
18 old-client backup files, and matched raw test counts and both release records.
The artifact manifest is 10125 bytes, SHA256
59D4BB7E149E7EE5AC2EBBA81B78327DB0B7F671303765C4DC837907EB8DA224.
The earlier isolated-verification proposal above is now approved and completed;
its original pending wording remains a record of the earlier checkpoint.

[PR1359](https://github.com/UnlikeOtherAI/Nessie/pull/1359) merged at 07:11:54Z
as 1895d0e30341c221ce241ab35c53cff8e8b192e0 from exact tested f7683117b.
All 12 required checks were green. Actual parent CI38841873721 and aggregate
Test116791158239 passed all eight legs; Desktop CI38841873768 passed both checks.
The evidence-only owner guide update62d636387 is integrated here; the delivery
head retained its accepted source and checks. Main CI38865688005 passed,
including actual aggregate Test116867891271 at07:41:50Z. Automatic
[Deploy38868863856](https://github.com/UnlikeOtherAI/Nessie/actions/runs/38868863856)
published all three verified images: web116868047857 at07:42:35Z,
admin116868047895 at07:42:51Z and app116868047740 at07:45:57Z.
Hetzner job116869334238 explicitly deployed
1895d0e30341c221ce241ab35c53cff8e8b192e0: Deploy prebuilt images succeeded
at07:50:26Z and the job at07:50:28Z. The overall run succeeded; parent fetched
that exact main revision and verified deployed ancestry. Production is confirmed.
Initial automatic Deploy38865688038 skipped publication/deployment and remains
historical evidence. The five-minute automation remains paused.
