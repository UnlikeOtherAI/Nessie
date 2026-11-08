# Native Finance dependency, migration and deployment audit

The pinned Finance diff does not require a Windows, Linux, macOS, iOS or Android native build. The extracted executor no longer depends on the private runtime, database or schema package, and mobile reaches only the unchanged custom-theme schema subpath. Native Finance remains unavailable: the three SQL candidates are outside deployment history, and neither this review nor the earlier foundation results establish release acceptance.

The most consequential deployment finding is the new policy enum. Once a new replica writes a native Finance policy rule, an old generated Prisma client can no longer safely read every policy row. Canonical admission needs an explicit mixed-generation and rollback decision.

## Scope and provenance

- Review date and host: 8 November 2026, Minis.
- Absolute tool-prepared worktree: C:\Users\ondre\.t3\worktrees\Nessie\t3-623bc28a.
- Assigned branch: t3/native-dependency-audit.
- Initial status: clean, including the already initialized executor submodule.
- Required and observed initial HEAD: 37660de36560fa645cba1f03c2a42e2455a7389d.
- Executor submodule: 7939fa6b156cd010541181f07a9f81eea91a9660.
- Local origin/main merge-base used for scope comparison: ecf5500727515149715432b9777eb55cf0cecace; 451 changed files. This is the comparison available in this checkout, not a claim about the current remote main tip.
- Sole write: this report. No audit test was proposed or authored; the coordinator was told this before writing. No product, config, migration, acceptance or other numbered ownership file changed.

I read the shared worker contract, fixed seams and section 19 in native-wave3.md, native-build.md, native-wave2.md, AGENTS.md, the build/release and testing standards, local-state standard, native-admin-cache contract, deployment/redeploying.md and the credential-authority cutover guide. Composition follows the [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md). ChatterBox was unavailable; no board registration or reservation is claimed.

This is source inspection plus bounded source-analysis execution. No dependencies were installed. The existing TypeScript 5.9.3 parser was read from the tool installation in C:/Users/ondre/Projects/nessie/node_modules; nothing in that checkout was written. No package tests, database, generated client, compiler build, Turbo, server, browser, PDF render, native toolchain, SSH workload or deployment ran here. The parent's reserved Maxis native-foundations-10 result is independent evidence and is not supplied by this review.

## Ranked findings

### F1 — P1: native policy enum admission needs a compatible rollout and rollback boundary

**Evidence.** migration-candidates/20261108-native-policy-resources.sql:2 adds five PolicyResourceType values. The old datamodel at the comparison base has none of them. api/src/services/policy-rules.ts:70, unchanged from that base, reads full policyRule rows, including resourceType, with no resource filter by default. api/src/routes/policy.ts:81 accepts reviewed rule creation. infrastructure/compose/redeploy.sh:272 applies migrations before rollout; rollout then brings up the new API beside the old API. api/prisma/deploy-incompatible-migrations.json contains no native candidate because no canonical migration exists yet.

**Counterexample.** During the overlap, an authorized person creates a finance_invoice rule through the new replica. A request to list that organisation's access rules reaches the old replica. Its generated enum cannot represent the stored value. The same row remains after the new replica fails, so a later old-image rollback is unsafe even if every new native ledger table was additive. No seeded default grant is needed for this counterexample. Reconcile's policy-defaults.ts currently seeds no native Finance rule; retain that property.

**Required fix.** Before committing the canonical enum migration, either deploy an earlier reader-compatible generation while native rule writes remain withheld, or put the final migration name and this reason in the incompatible-migration manifest so all old API/worker replicas drain before new writes become possible. Choose compatible-only rollback after any native rule exists. Existing manifest entry 20261013190000_owned_mcp_catalog documents the same generated-enum issue. Do not add a default grant or discard the rule to recover.

**Maxis proof.** Use the actual previous generated client against an isolated upgraded database containing one authorized synthetic native policy rule. Exercise listPolicyRules and the rollout/failed-boot recovery boundary. Demonstrate either compatible coexistence or that no old reader starts after the write. This is a source-derived counterexample; the old-client failure has not been executed here. Cached old admin bundles also require a real update/recovery check through the existing native-admin-cache flow; that is browser/server verification, not a shell rebuild.

### F2 — P2: candidate-transaction success does not qualify the production migration failure path

**Evidence.** The repository SQL statement splitter found 121 top-level ledger statements, five policy statements and eight core-evidence statements, with no file-level BEGIN, START TRANSACTION, COMMIT or ROLLBACK. The BEGIN/END tokens inside PL/pgSQL functions are function bodies. The foundation guide describes applying a candidate transaction; production instead invokes prisma:migrate:deploy. redeploy.sh:238 permits automatic failed-migration resolution only for two specifically established atomic failures, and explicitly excludes half-applied migrations.

**Failure to exclude.** A runner or connection failure after native tables/columns exist but before all final guards exist can leave a different state from a failed parent-controlled transaction. An enum failure after only some additions can also make a blind rerun collide with an existing value. Source inspection does not establish the transaction behavior of the installed Prisma engine or PostgreSQL protocol, so this report does not claim that either partial state was reproduced.

**Required fix/check.** Qualify the exact eventual canonical files through the real supported Prisma deploy interface, with injected failure after early DDL and before the final required-evidence/complete-operation guards. Record the database catalog and migration metadata after failure, then prove the supported retry or forward repair without deleting failed history. If the runner does not guarantee whole-file rollback, make the intended transaction boundary explicit in the candidate before final verification, or supply a reviewed partial-application recovery procedure. Keep enum addition committed before any separate migration uses its new values. A wrapper or statement change changes candidate bytes and requires a new hash and rerun. Do not put these files in RESOLVABLE_FAILED_MIGRATIONS merely because a wrapped candidate test rolled back.

### F3 — P2: green ordinary CI does not execute the exclusive native database cases

**Evidence.** .github/workflows/ci.yml:387 and :399 create/use nessie_test for every test leg. api/test/finance-clients-fixture.ts:16 requires a database pathname containing clients_finance; finance-native-ledger-db.test.ts:10 and finance-native-core-db.test.ts:14 choose test.skip otherwise. finance-native-read.fixture.ts:9 and finance-native-disclosure.fixture.ts:9 repeat that restriction. scripts/ci-tests.mjs passes the leg environment through; it does not rename or prepare an exclusive Finance database. The test file glob discovering these cases therefore does not mean their assertions ran.

The Upgrade Path job restores its historical baseline and runs migrations, but its Validate schema step calls prisma validate, which validates the datamodel rather than database drift. api/scripts/upgrade-smoke.mjs checks migration counts and selected core/credential-retirement queries, without a native table, field, trigger or function query. It cannot alone detect the missing canonical native objects described below.

**Required fix/check.** Preserve the exclusive-database restriction. Before acceptance, attach the parent's exact-revision, all-candidate, zero-skip native Turbo results to the release evidence. If recurring CI coverage is intended, give the Finance suites their own migrated database and serialized execution owner; merely renaming the ordinary concurrent API database would not isolate installation-wide transitions. Include native catalog/Prisma readback in the retained-upgrade proof. Keep rendering/component/browser suites local-only; this finding requests no UI in CI. No test or CI change is authored by this worker.

### F4 — P2: native verification guidance still describes the pre-extraction dependency graph

**Evidence.** docs/standards/testing.md:46 says Windows follows the Prisma generator. .github/workflows/desktop-ci.yml:189 says the executor depends on @nessie/db and generates Prisma before its build. At the pinned public executor revision, executor/package.json instead depends on executor-protocol, executor-support and local-inference-host; neither its manifest closure nor the parsed source graph reaches private schemas/runtime/db or Prisma. The actual CI selector already skips Windows for this Finance datamodel change.

**Required fix.** Align the standard and job rationale with the extracted dependency graph, while retaining actual toolchain/lockfile input checks. Parent owns any recipe changes. A future dependency on a private package would require a new closure audit and matching scope/release wiring. Do not rebuild or install Windows applications merely to satisfy the stale generator explanation. This finding identifies inconsistent guidance, not a current missing Windows build.

## Known admission blocker: native schema is not yet in deployable migration history

This is deliberate unfinished work recorded by the shared contract, not a newly discovered escape or a request to enable Finance.

api/prisma/schema.prisma:16671 declares native models, including FinanceNativeOperation.writerTransactionId at :16742 and FinanceNativeDocumentEvidence at :16952. The source adapter queries these delegates; core issuer/read services need their tables and the commercial_profile column. No finance_native table or native Finance policy enum addition occurs anywhere under the 750 canonical migration files at this revision. Only the seven older binding/draft/books migrations were added relative to the comparison base; all were additions, with no existing canonical migration edited or removed.

The candidates live under docs/, which .dockerignore:41 excludes. Production deploy reads api/prisma/migrations, not the datamodel or docs/. Generated Prisma can therefore compile with new delegates while a deployment database still lacks their objects. Neither compilation nor an image hash closes that gap. Keep native effects unavailable until verified candidate bytes have become new canonical migrations and clean/retained deployment paths have passed.

| Candidate | SHA-256 at the pinned revision | Order and consequence |
| --- | --- | --- |
| 20261108-native-ledger.sql | ed37b89e014b7457495a2337a9a0605ccabd5870cf2eb06ccd5d00b3b69fdd1e | First: 13 tables, indexes, FKs, operation/event/economic guards and the top-level writer transaction barrier |
| 20261108-native-policy-resources.sql | b6bfd128b5d1c42ca2e5f771a6468803d8bc88139c217174d00d3ada1f7abd1d | Separate native policy enum expansion; no grants |
| 20261108-native-core-evidence.sql | b4d544ec36d9febf9770424f715bbf653eb992deecf5e762254f38f515331120 | After ledger/policy per its contract: nullable commercial_profile, the fourteenth table, immutable/full legal evidence and deferred document completeness |

The fixed ledger bytes are not the earlier 938a9ce2 candidate. The foundation report records an actual released-savepoint bypass with two retained committed synthetic operations/events under the old guard. Do not replace that database, edit those rows or reuse the old candidate pass for the repaired bytes. A new canonical migration is immutable from its first commit, even before merge; any later repair is another migration. Preserve the exact candidate-to-canonical byte/digest mapping. If wrapping or ordering changes the bytes, verify the changed artifact first.

## Actual dependency and packaging trace

I parsed import/export declarations, type-only imports, literal dynamic imports and require calls with TypeScript 5.9.3. Local .js specifiers were followed to source, workspace names/subpaths to their package export source targets, and root export-star barrels recursively. This is deeper than the native-input regex, but it is still source analysis: third-party package implementations and emitted/bundled resolution were not executed. There were no unresolved local imports or computed import/require specifiers in the traced native source sets.

| Entry or source set | Observed closure | Build implication |
| --- | --- | --- |
| executor/src/index.ts | 363 value modules; 367 including type-only imports. Workspace imports only executor-protocol, executor-support/responses-input, executor-support/url-safety and local-inference-host. No Finance, private runtime/db/schemas or Prisma modules. | Finance source/schema changes do not change the installed executor payload. |
| All 374 non-test source files in executor/src and the three consumed public workspace source directories | Same workspace import set; no private-package targets, unresolved local imports or computed module specifiers. | Includes compiled files that might not be reachable from the main runtime entry. |
| mobile/index.ts | 90 value modules; no Finance module. @nessie/schemas/custom-theme resolves to custom-theme → organization-theme/colour; @nessie/screen-bar is independent. All 69 non-test mobile/src files show the same two workspace imports. | No iOS/Android binary input changed through these new Finance exports. A package-level build of all schemas is not evidence that Metro consumes their root barrel. |
| packages/runtime/src/finance-native-source.ts | 391 value modules in the source trace; reaches the native source schema, native ledger, private @nessie/db and the root schema barrel. External @prisma/client is required. | This is an API/worker runtime dependency. Do not generalize its exclusion to a future native consumer. |
| packages/runtime/src/consumed-source-sink.ts | The new FinanceNativeSource import is type-only. Value uses of the source adapter remain in its own subpath/worker adapter. | Type reachability and bundled value reachability are distinct. |
| Desktop platform recipes | Default Tauri frontend is hosted admin. Windows/direct Mac resource preparation uses the public executor entry; Linux configuration has resources: [] and its build script does not prepare the executor. | No changed shell source, Cargo input, packaged runtime or toolchain closure in this task's diff. |

The source-adapter path is concrete: runtime/finance-native-source.ts → schemas/finance-native-source.ts → finance-native-ledger.ts → issuer/money/client contracts. Its value imports from @nessie/schemas also reach index.ts:341–345 and the other Finance modules. This shows why scanning only direct native filenames or names in a regex cannot prove a dependency boundary. At this revision that path is outside the extracted executor, so it does not require a native rebuild.

The actual existing nativeLockfileChanged implementation, run against the real before/after lockfiles, returned false for both Windows and Linux. New pdf-lib/fontkit/Noto Sans API records did not change either native dependency closure. This is a classifier result backed by the source/manifest trace, not a native build pass.

### Exact exports and parent-owned wiring

No new interface is exported by this report. The reviewed implementation already supplies:

- @nessie/schemas/finance-native-operations and /finance-native-rules, plus root Finance ledger/document/settlement/rules/operations exports. The source-receipt schema is specifically @nessie/schemas/finance-native-source; it is not a root-barrel export at this base.
- @nessie/runtime/finance-native-source and /consumed-source-sink. finance-native-source-evidence.ts is an internal transitive module and needs emitted output, not another public export.
- api/tsconfig.build.json:17–20 maps runtime/schema subpaths to dist declarations. These mappings cover the reviewed new subpaths; no missing declaration alias was found by inspection. Actual test:build-declarations execution remains parent-owned.
- Worker admitNativeFinanceSource and authorizeNativeFinanceSource import the actual runtime subpath. Its presence is not agent-tool registration or supported retained-card recovery acceptance.

Parent integration must rerun the source/manifest/lockfile audit after all later ownership sections land. New schema subpaths, an additional root-barrel export, or a changed runtime dependency cannot inherit this pinned result. No central locale registration is needed for this report.

## Required jobs and platforms

The actual filterNativeInputs plus scopesForFiles probe for all 451 integration changes selected code, API/worker/executor/other test legs, smoke, upgrade and all three production images. It selected neither desktop nor windows_native. A schema-only probe selected app/admin images and upgrade, with no web image or native job. Candidate-only docs changes selected none of those expensive steps. The probe called pure source functions without installs/builds or changing CI files; scheduled/unavailable-baseline CI can still choose its documented full-run policy.

| Component or check | Classification for this pinned task |
| --- | --- |
| Portable lint/typecheck/build, generated Prisma, actual Finance package/DB gates and machine-only declaration tests | Required on the parent's reserved Maxis environment, bounded concurrency and at most 5 GiB compiler heaps. Generate Prisma once before dependent builds. |
| Linux Desktop Bundle and Windows Native required status names | Successful explicit skips for this diff under the ordinary available-baseline scope. No local native compilation, installer, signing or installation required. |
| macOS desktop/menu bar, iOS, Android and Fedora/RPM/Wayland | Skip; no changed source/build/dependency input for those native components or Linux-specific behavior is established here. |
| Hosted admin Finance UI and accepted admin release | Parent's relevant local headless user journeys, changed-state screenshots and native-cache update/recovery flow remain required when the owning UI lands. They do not authorize native binary builds. No UI suite belongs in CI. |
| App/admin/web Production Image jobs | All three selected by this integration diff because packages/manifests/lockfile enter image inputs. Build the exact final Dockerfiles; do not substitute runner-only TypeScript success. |

## Clean database, retained upgrade and recovery checks for the parent

1. **Clean canonical path.** Verify Git revision, SQL hashes and exclusive database identity. Apply all canonical predecessors, then the final new migrations through Prisma migrate deploy. Compare pre-native baseline drift and post-native drift; inspect all 14 native tables and every constraint, function, ordinary/deferred trigger, writer_transaction_id default and ledger/transaction unique index. Run actual native Prisma reads/writes through the supported fixtures with DATABASE_URL and TZ=UTC exported. A prisma validate pass is not this check.
2. **Retained supported upgrade.** Restore the supported baseline fixture with real older binding/draft/books data, deploy the identical canonical files and assert existing rows/keys/evidence survive unchanged. Verify native absence becomes the complete guarded schema, not just a matching migration count. Native enum old-reader compatibility uses F1's separate mixed-generation test.
3. **Retained failed experimental history.** The old candidate database is not a shipped canonical baseline. Preserve it and its bypass receipts/events. Reapplying the corrected CREATE TABLE initial candidate over it cannot qualify an upgrade. If it is used to test repair, clone it and use a separately reviewed forward repair that accounts for existing transaction/evidence history; never invent accepted legal evidence or transaction provenance for old rows. Otherwise retain it as negative evidence and verify the corrected initial bytes on a fresh reserved database.
4. **Partial failure.** Inject failures via the exact migration runner as in F2. Save migration metadata/catalog/logs before retry. Do not edit committed migration bytes, delete failed migration rows, drop partially created tables or erase a stuck item to obtain a green result. A supported repair must explain and preserve the state it repairs.
5. **Backup/restore.** Keep PostgreSQL and uploaded/frozen document bytes outside every worktree. Restore them together to an isolated target, verify stored hashes and protected reads, and retain unavailable source/authority status where appropriate. A database-only restore does not recover frozen artifacts. Preserve the protected UOA capability floor 2 and holder-stop proof; an offline restored backup must complete retirement/reconciliation under a compatible build before admission. Never boot an old credential/profile authority as rollback.
6. **Final later-wave candidates.** This base has only the three candidates above. Lifecycle/artifact/dispute/fence candidates from later workers need their own dependency order, schema/SQL drift and retained-state failure review. This report does not preapprove them or the final deployment.

No native candidate currently drops an old table/column or sets an old column NOT NULL. The new commercial_profile is nullable. Those additive shapes alone do not settle enum decoding, later guard changes or the final previous-client compatibility classification.

## Exact-SHA image and deploy audit

Source inspection found the expected closure for these modules, with actual image execution still required:

- Dockerfile.app copies the full allowed context, freezes installation, generates Prisma, then lint/builds API and worker through Turbo. The renderer loads two fixed @fontsource/noto-sans WOFF paths and verifies their hashes in api/src/services/finance-native-render/pdf.ts:11–32; pdf-lib 1.17.1, fontkit 1.1.1 and Noto Sans 5.2.10 are API dependencies. Confirm both emitted runtime source-adapter modules, the schema subpaths, generated client and font bytes in the final app image with a synthetic non-live read/render smoke. No remote-font/browser dependency was found in this renderer path.
- Dockerfile.admin copies packages, executor workspace sources/build support, root scripts and api/prisma before generation and the scoped admin build. New locale catalogs and actual lazy native Finance UI outputs must be present in its accepted admin release inventory. Dockerfile.web separately compiles its graph from its explicit context. No changed module here requires adding an executor binary to either static image.
- CI resolves image inputs independently and saves exact-SHA artifacts. Deploy must consume the trusted selected run's three artifacts, verify OCI revision labels, and promote those bytes. For identical-tree promotion the image label and NESSIE_SOURCE_REVISION may name the verified branch SHA while the published tag names the main SHA; record both rather than claiming runtime revision from a tag or browser request.
- A missing/mismatched/expired artifact fails promotion; it is not permission to rebuild on Hetzner. A branch that skipped an image cannot supply the all-three-image identical-tree shortcut. Main must produce/reuse its complete artifacts through the gate.
- Migrations, reconcile and health/public endpoint checks stay within the protected deployment lock and capability floor. Reconcile must create zero native default grants. Failed new boot or migration does not justify replaying old credential holders or an enum-incompatible reader. F1's final rollout decision must be reflected in the exact promoted revision.

## Executed evidence and limits

Executed on Minis at the pinned revision: clean/root/branch/HEAD/submodule checks; source and manifest inspection; TypeScript-parser module traversal and all-native-source import inventory; actual before/after native lockfile classifier; pure component-scope probes; SHA-256 of all candidate bytes; SQL statement splitting for top-level boundaries; canonical migration name-status inventory; remote read access, staged git diff --check, and single-file Markdown/newline/trailing-whitespace checks. The parser traversals reported zero unresolved local imports and zero computed module specifiers in the native sets. These probes read source only and wrote no generated output.

All package, DB, UI, PDF, container, native and deployment tests remain **UNEXECUTED by this worker**. Earlier Maxis results are historical and explicitly pinned in native-foundations-verification.md; the old savepoint failure remains a failure. The coordinator must attach current exact-revision execution before closing acceptance. This report grants no financial effect, bank execution, customer message, identity authority, agent access or public sharing.
