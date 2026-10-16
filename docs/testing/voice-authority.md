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

## Source review and current limits

Prepared from exact main `844aa5d5d3d868a1ef53a24a12f305ee02d7f8be` on
`fix/sol-audit-voice-authority-delivery-20261016`. Only source preparation and
static Git/file review are authorized at this checkpoint. Tests, compiler,
lint, builds, package installation, Prisma generation, migrations, database
operations, servers, browsers, native apps and live providers have not run.
Migration compatibility and runtime acceptance remain unverified. No previous
broad identity run substitutes for this focused gate.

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
