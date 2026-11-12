# Organisation and team creation recovery

Home: the existing team menu. Doorway: **Add a team**, then **Create team** or
**New organisation**. The form and controls are reused. No new sign-in or
reconciliation screen is introduced.

## Contract and rollout

The upstream candidate is branch `fix/nessie-create-operation-recovery` in
UnlikeOtherAI/UnlikeOtherAuthenticator. Require its authenticated
`GET /org/creation-contract` on every serving replica, with version 1 and a
stable registration ID. Keyed POSTs and creation-status reads require both the
operation key and `X-UOA-Creation-Registration`. A different registration never
turns an old operation into an absent one.

Drain old Nessie API creation writers, apply the data-lifecycle migrations and
`20261112161000_provisioning_retry_origin`, and generate Prisma before boot.
UOA receipts have no expiry; the local origin cannot change after insertion.
Legacy rows with no origin and no returned IDs remain unresolved. Inventory
only counts and stable operation IDs; never backfill from names, slugs, a later
login or a guessed registration. That historical limitation blocks claiming
all old requests recovered. No legacy intent is deleted or redispatched.

## Focused checks

Run on Maxis in the owning verification checkout. Export a disposable migrated
`DATABASE_URL`, `TZ=UTC` and the normal hosted encryption fixture ring. Use
bounded Turbo concurrency and build prerequisites; do not run database suites
with an unset URL.

```powershell
pnpm exec turbo run test:creation-recovery --filter=@nessie/runtime --filter=@nessie/team-admin --concurrency=1
pnpm exec turbo run test:creation-recovery --filter=@nessie/api --filter=@nessie/admin --concurrency=1
pnpm exec turbo run lint typecheck build --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/web --concurrency=2
pnpm exec turbo run test:ui:creation-recovery --filter=@nessie/admin --concurrency=1
pnpm --filter @nessie/admin test:e2e:creation-recovery
```

The focused regressions cover committed intent before dispatch, lost upstream
reply, process-independent replay, once-only audit, unchanged original key,
immutable origin, registration/assurance replacement refusal, legacy unknown
refusal, exact transport headers and named absence, client reload persistence,
account isolation, paced retries and duplicate mounted doorways.

## Hands-on acceptance

Use the actual team menu on desktop and phone. Create a team and an organisation;
discard the API response after upstream commit and interrupt the API before
dispatch in separate runs. Restore service without changing the form or key.
Verify the form opens the one resulting team, the roster has one new resource
and the local/upstream audits each contain one creation entry. Repeat after a
browser reload. Ordinary bearer renewal must preserve recovery; changing
account/team or replacing original assurance must stop it before dispatch.
Exercise an unavailable UOA, a definitive slug conflict and a team-switch
failure after confirmed creation. Keep the original request while recovering
the switch. A typed correction after a definitive validation refusal gets a new
intent. No server identity/profile mirror may be introduced by these fixtures.

UOA's machine-only interface was exercised separately on Maxis at `eae161fa`:
real loopback HTTP, PostgreSQL/RLS, discarded create response, API restart,
status read, replay and changed-registration refusal. Counts remained one
organisation, one default team, one audit and one receipt. Its API lint,
typecheck/build and 16 focused PostgreSQL tests passed at `82847286`; the only
later change added the opt-in manual fixture. Synthetic product config/JWKS
transport was controlled; no live account or provider was used.

Nessie's package, database, browser and end-to-end consumer checks remain pending
until recorded against the integrated candidate. No native source changes or
Computer fixes are part of this work. Screenshots are not captured by these
checks; the final PR has a shared cap of 20 evidence images.

The rendered dialog fixture disposes both its session cache and the shared theme
cache after unmount. The latter otherwise leaves a 30-minute collection timer
running even after every assertion passes.

The shell owns one `TeamCreationProvider` and one existing creation dialog.
Rail, phone-header and native-menu triggers open that same surface; retained
intent recovery therefore opens one dialog after reload. The browser journey
asserts a single dialog as well as a single creation and context switch.
