# UOA identity authority cutover

UOA-bound local users/orgs/teams = stable refs only: `email`, display name, avatar, pronouns, hierarchy labels nullable; never written by login/refresh/switch/upstream mutations. Org/team membership rows exist only in unbound local mode; reviewed cleanup removes bound copies after custody/owner FKs migrate to stable refs. Product grants, projects, history, IDs intact.

Local mode retains profiles/hierarchy/memberships; tx boundary refuses local principal targeting bound org pre-write. UOA admission requires explicit recognized org/team roles (1st ref grants no ownership). Default project: `General` (never copied team name). First/repeat sign-ins exit before local membership writes (no null-role anchor). Account-link updates strip copied role/team-list keys from link metadata; team enablement metadata stays separate.

## Live reads

- Original admitted actor required on agent detail, conversation lists, deep links, bindings, trigger setup, home-DM exceptions, DM metadata, conversation creation — never reconstructed actors, bare identity via unconfigured transport, serialized receipt-less actors, or retained channel/local membership.
- Project citations: direct content-read policy for exact cited projects in selected team (public/admin need no explicit membership; protected discovery, other teams, removed projects grant nothing).
- `readCurrentUoaTeamDirectory`: canonical `/org/me` via shared UOA request boundary; no local/persisted/cached fallback. Sharing scoped to exact immutable identity + per-instance custody resolver.
- Shared pinned GET retry: idempotent `GET` on HTTP `408|429|500|502|503|504` or explicitly transient transport code; ≤3 attempts, 100/200 ms backoff, honors longer `Retry-After`, 10s total deadline (or shorter caller budget; skips retry if wait exceeds budget). No retry on `400`, auth/membership/assurance refusals, malformed 2xx, generic transport errors, or `POST`/`PUT`/`DELETE` (incl. one-use confidential exchange & assurance validation). `GET /org/me` reuses valid short-lived subject assertion (UOA rechecks epoch/assurance/membership; doesn't consume exchange's one-use assertion ID). No cache/grants/fallback.
- `authorityFailure`: closed kind, HTTP status, allowlisted public protocol code (no upstream msg/body/headers/identity); unknown codes stay internal for refusal. Eval errors attach beside top-level code.
- Live summaries/directories: exact UOA team IDs only; selected team member count from exact-team roster (absent for others). Channels allow null team label. Public contact/newsletter forms use product form title as `brandName`.
- Auto membership rules: retain authorizer's immutable assurance credential ID; re-resolve after pacing pre-page/write. Health alerts go only to original stable author ref w/ rule/team IDs. Proof-less legacy rules need reauth.

## Read-only inventory and reviewed apply

Build `@nessie/schemas` via Turbo; export private `DATABASE_URL`; from repo root:
```powershell
node scripts/uoa-authority-cutover.mjs --organization-id=<local-organization-uuid>
```
Repeatable `--organization-id` or `--all-uoa` (adds orphan UOA refs). Dry run (repeatable-read RO tx): stable IDs, copied-field presence, grant IDs, conflicts, SHA-256 digest (no values/passwords/assurance).
- Apply `--apply --reviewed-digest=<digest>` (serializable tx; unchanged digest + 0 conflicts; idempotent w/ new digest): clears profile/hierarchy fields, deletes bound org/team membership copies, strips copied roster keys from first-party account-link metadata, verifies project/channel grant IDs survive. Aborts on missing bindings, flattened hierarchy, local creds on UOA principal, mismatched product subjects.
- DeepCRM approvals: nulls `context.deepCrm.requesterName` & `teamName` only (preserves refs/decisions/frozen args/continuation proof; malformed/foreign-team stops apply).
- Preserved saved authorities (IDs, presence, SHA-256 fingerprints; never printed/rewritten): runs, DeepWater research + `deep_water.brief.action` (fingerprints `sourceActor` only), personal binding, Board/Dashboard epochs, outcome approval, connected-account, monitor, endpoint grant, question release, newsletter, disclosure, native coding (reports original coding namespace capture + terminal withdrawal presence). Missing legacy originals need explicit repair.
- Pilot gate: protected UOA capability floor `2` + non-rolling holder stop proof ([credential-authority cutover](../deployment/server-codex-retirement.md)); Codex-only floor `1` insufficient.
- Human DMs: exact person/self keys→`Direct Message`, group keys w/ human participants→`Private chat`; agent rooms unchanged; unclassified=conflict. DM IDs + grants verified.
- Advertises `UOA_AUTHORITY_READER_VERSION=1` (explicit `0` refused). Neither enables SSO nor attests prod migration.

## Orphan bootstrap-team prerequisite

`TEAM_UNBOUND` blocks main cleanup. Retire legacy bootstrap team only when anchor project already belongs to canonical UOA-bound team in same bound org (5 explicit IDs):
```powershell
node scripts/uoa-legacy-team-migration.mjs --organization-id=<local-org-id> --legacy-team-id=<legacy-local-team-id> --target-team-id=<canonical-local-team-id> --uoa-organization-id=<exact-uoa-org-id> --uoa-team-id=<exact-uoa-team-id>
```
- RO repeatable-read inventory (IDs, fingerprints, conflicts, SHA-256 digest). Refuses system/org-wide teams, external bindings, deleted/root projects, local-only members.
- Only standard non-system channels in anchor project w/ empty threads & no dependents move. Catalog checks actual FKs (incl. future/compound), loose columns, saved authority, queued payloads, org-scoped JSON refs; never rewrites/deletes custody/continuation/queued work.
- Apply `--apply --reviewed-digest=<digest>` (serializable tx, locks teams/project/channels, rechecks report): updates channel team FK only, deletes legacy UOA membership copies, retires orphan team. Preserves IDs/content/config/timestamps/grants. Rerun main inventory after; retired source reported missing (old digest refused).

## Verification

- `pnpm exec turbo run test:authority-cutover --filter=@nessie/api --concurrency=1` (`DATABASE_URL`). Additive nullable migration changes no values.
- Worker creates assurance resolver, human admission factory, bounded person display resolver per `startWorker` (no shared import-time cache/receipts; display ≠ auth receipt).
- Boards: `canActorEditProjectBoards` uses process-local actor receipt (bound) or active unbound membership (local) + project grant.
- Cleanup items: remaining FKs to local membership tables block apply until stable-principal migration lands. Call events: updated signals drop provider meeting URI only; missed-call msgs→`Missed call` (IDs/meta/history kept; malformed stops apply). Board-source identity mappings clear copied human label (mapping/provider subject/tenant/principal ref/creator kept). Newsletter publication contexts kept separately from send authority (new labels use campaign From name; unsent w/o authority held); immutable send epochs (incl. retired/incomplete) + current-epoch pointer kept. DeepCRM sync fingerprints `ProductTeamEnablement.metadata.sync.identity.authorizerOrigin` (`deep-crm`) only, kept. UOA-human Clients msgs clear reviewed human `authorLabel` only (bytes/IDs/agent/provider labels kept).

## Refresh retains its original

- Refresh rotates transport creds, keeping original assurance ref/ID, absolute deadline, client domain, connection, selected org/team, token version. Local decoder random UUID discarded once confidential proof matches predecessor encrypted custody (reuses custody ID, no new assurance row). Legacy proof-free family stays proof-free.
- Publication locks/rechecks original (incl. revocation) & checks binding in family update (rejection rolls back). Deadline cannot slide past predecessor/original.
- Proof-bearing cross-scope change → non-consuming `INTERACTION_REQUIRED` (source family intact, incl. resumed intent); fresh target auth creates own family/original. Legacy proof-free switch issues no authority/proof.
- Proof-bearing token exchanges require `assurance_version: 1` pre-directory read/custody publication (missing/unsupported fail closed; legacy proof-free unchanged). DB/tx errors stay retryable (never revocations).
