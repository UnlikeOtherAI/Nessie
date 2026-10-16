# Saved-actor app recovery delivery — N-42

This source-only assembly starts at main
`38f67cb479a709b99fd1b35eb62aa9159382b82a`, using only the scoped recovery
reconciliation recorded at parent `1e1bb8ca12e9744b00c6344478aec9d3e224540e`.
Its extraction sources are `cdd436032525b927eef16c76384a15c4155ae117`,
`25484382b2c1f00204b7ca948a9aa393d2d80e7f` and selected-team correction
`973db15b59258ea96540b88ebb2e4a6718ec0d06`. These identify source provenance,
not test passes for this assembled tree.

## Exact manifest and owning seams

The twelve production paths are:

- `api/src/services/app-connection-recovery-state.ts`: current saved-person
  authority, selected-team/thread gate and team-scoped routine dependencies.
- `api/src/services/app-connection-recovery-actions.ts`: prepare a receipt
  before locks; carry selected team through credential/probe/resume checks.
- `api/src/services/app-connection-request-presenter.ts`: optional prepared
  authority dependency and root-client preparation for recovery requests.
- `api/src/services/app-connection-continuation.ts`: receipt preparation and
  propagation only, preserving the existing grant writer/readiness behavior.
- `api/src/services/app-connection-client-actions.ts` and
  `api/src/services/app-connection-request-actions.ts`: prepare before claim
  locks and pass the receipt into locked presenter reads.
- `packages/mcp-manage/src/mcp-instance-testing.ts`: pass admitted team and
  expected instance scope into the existing credential resolver.
- `packages/mcp-manage/src/apps/app-connect.ts`: propagate team in handshake
  and capability refresh probes.
- `api/src/routes/mcp/instances.ts`: propagate admitted team in manual test,
  refresh and healthcheck calls.
- `worker/src/run/pa-tools/connector-runtime.ts`, `connector-provisioning.ts`
  and `connectors.ts`: require/carry the admitted selected team to the probe.

Support paths are the three package manifests and `turbo.json`; test files
`api/test/app-connection-recovery-authority.test.ts`,
`api/test/app-connection-recovery.test.ts`,
`packages/mcp-manage/test/probe-selected-team.test.ts` and
`worker/src/run/pa-tools/connector-probe-team.test.ts`; this guide,
`docs/testing/app-connection-recovery.md` and `docs/testing/focused-gates.md`.
No dependency/lockfile, schema or migration change is included.

## Source review and preserved contracts

The conversation recovery card remains the in-context doorway; Apps owns the
connection. Recovery refuses absent selected teams, missing original proof,
denied/unavailable current authority and a thread outside the selected team.
Routine counts and resume work are scoped to the same team/thread, credential,
health revision and original person. Saved owner claims never replace current
authority. Existing explicit-resume and exactly-once catch-up behavior remains.

The existing runtime receipt boundary prepares remote authority before local
claim/grant locks and rechecks subject/binding/epoch on consumption. No upstream
endpoint, identity store, runtime error-classification change or new UOA contract
is introduced. Native unbound installations still use current local membership.
`mcp-credentials.ts` stays main-identical, blob
`3cabf0b673f1b413d008b7d632563eba01fdb79b`: absent-team resolution preserves
the existing chain; shared OAuth stays effective-user-only.

Main's masked-secret `selectedTeamIdOf` and role normalization are retained.
The manual route's scope comments and `docs/done` path are unchanged. All N-37
descriptor conversions remain intact. Continuation keeps main's
`setAgentExplicitToolAccessEntries` call, transaction structure and conditional
readiness update; the separate canonical in-transaction grant/readiness rewrite
is excluded. The fairness sweep and its two test files are unchanged.

Static source review verifies those preserved blocks and the exact twelve-file
production manifest. Targeted ESLint on the twelve production and four test
files passes; this is not compiler or runtime acceptance.

## Focused cases and fixture preservation

The authority source covers stale owner claims, current selected-team override,
pre-lock read consumption without HTTP under locks, changed identity epoch,
revocation, missing original proof/team and a controlled outage followed by
recovery of the same intact request. Its UOA transport is a controlled fixture,
not live UOA acceptance.

The existing real-PostgreSQL recovery case retains its original privacy,
exact-credential, masked-secret, revoked-binding, failed-probe, policy-refusal
and concurrent exactly-once catch-up assertions. The added sibling-team case
refuses the same user's recovery thread even with an organization-scoped
connector. Teardown is registered before setup, always disconnects, retains
failed rows with identifying diagnostics and cleans only its own successful
fixture. A failed run is not repaired by deleting or hand-editing its records.

MCP selection adds selected/absent/sibling-team probe coverage and retains
`mcp-instances.test.ts` lifecycle, OAuth user ownership, changed-binding and typed
401/403 cases. The worker test calls actual `runConnectorTestTool` through
credential resolution: the admitted channel team overrides a stale saved team;
a sibling admitted team never borrows that override, and no admitted team
refuses before credential reads. A controlled stop at secret resolution prevents
provider/network work. Installation/provisioning propagation is source-reviewed
and awaits compiler acceptance only; this worker fixture does not execute that
installation flow.

## Missing acceptance — all new-tree gates UNRUN

After parent review/integration/freeze and a fresh sole runtime allocation,
export an exclusive migrated `DATABASE_URL`, UTC and the hosted test encryption
ring; an exported admin URL must refer to the same isolated database. Preserve
the normal generated-client prerequisite, 5 GiB compiler bound and serial Turbo
chains. Stop on a missing prerequisite rather than generating or installing
outside the allocation.

```sh
pnpm exec turbo run test:app-recovery-delivery --filter=@nessie/api --filter=@nessie/mcp-manage --filter=@nessie/worker --concurrency=1
pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/worker --concurrency=1
```

The focused task has normal `^build`, disables test-result caching and selects
only the four test files above plus existing `mcp-instances.test.ts`. Verify the
real-PostgreSQL case executes without a skip. API's ordinary dependency graph
should satisfy the changed worker's required build; record its actual/cache
identity and source. If absent, report before separately allocating a worker
build. No separate build is needed when that normal prerequisite fulfills it.
No Designer, spreadsheet, broad audit, browser or fairness suite is selected.

Retained original-tree notes report corrected API 9/9 and MCP 11/11; they do not
establish new-tree acceptance. The unchanged fairness fixtures have historical
2/2 proof at `116227dacab579060f36c77eaed686167c1f97e2`, tree
`197dd80ed0a208cc60a0aabab476c98d4b174f25`, with retained raw hash
`4f1ca450229f3a30afca6825d17ae80991d0fb519deaed1259029acd7fa4cb99`.
See [the sweep guide](app-recovery-sweep.md) for its later combined delivery
proof; neither implementation nor verification is repeated here.

All new-tree tests, typechecks, required worker build, generation, installation,
database, server, browser, provider, native and live UOA acceptance are **UNRUN**.
This phase reads no credentials or capacity and claims no runtime allocation,
production delivery or broader canonical proof. Prior branches, raw failures,
generated-client backup and outputs remain preserved.

## First allocated attempt — blocked in worker fixture compilation

The 2026-10-16 sole native Maxis allocation froze
`c94c041064cf934d851526094f1b6f9e0d32a227`, tree
`8699cdfb888ecfe60e57feed42fd1f637adec51b`. Source remained tracked-clean
throughout the first exact command above. It used the existing isolated boundary
database environment, matching admin URL, hosted fixture ring, UTC, serial
concurrency, normal prerequisites/cache and the 5120 MiB bound. Credentials were
captured only in ephemeral memory using the narrowly authorized read-only lookup.

The command exited **2** after **34.717s**: **35 successful Turbo tasks of 37,
33 cached**. MCP-manage built after cache miss `76246931adb5cfe4`; its selected
suite passed **11/11**, zero failed/skipped/cancelled, 7,938.6227 ms.

The normal worker build executed after cache miss `452ae46488fbeade` and failed
TS2345 at `connector-probe-team.test.ts:105`. The new no-team fixture reconstructs
its tenant with a plain string `organizationId`, losing the existing branded
`OrganizationId` type. This is a fixture typing blocker; the build did not pass.
No test/production correction, retry, generation or cache workaround followed.

API authority and real-PostgreSQL recovery tests were not started; no new failed
PostgreSQL fixture was created by this attempt. Worker test output contains only
a cache-bypass announcement before Turbo aborted, with no case totals or test
acceptance. The conditional API/worker typecheck command never started. Full
acceptance and the required worker build remain pending a reviewed source
correction and a separately allocated retry; no live UOA/provider proof is implied.

Artifacts remain under
`C:/Users/ondre/.codex/audit-evidence/app-recovery-delivery-20261016/`:

- `gate-c94c04106-tests.log`: 18,814 bytes; SHA-256
  `34ecdb9bd09565d6570add77177d65f23007f258875d5d14bb214d7e624afbdb`.
- `gate-c94c04106-tests.result.json`: 72 bytes; SHA-256
  `234a40d8d30001681642647688d3e950566918f26d0fc11f39eb027c3ff1d028`.
- `gate-c94c04106-release.json`: 1,234 bytes; SHA-256
  `ca3d378e514672d8527341a07327322e7f432717292c0b70c15fd3bbd512ea50`.

`gate-c94c04106-artifacts.manifest.json` lists all seven raw artifacts with sizes
and hashes, including PID/parent/creation baselines and observed identities. At
01:40:14.5548988 UTC all 12 observed identities had exited: zero owned roots or
wrappers, observed/recursive descendants, new engines or owned listeners remained.
The 01:40:32.0006076 UTC follow-up was also empty. Original SSH 35564/50340 kept
their creation identities and 55446/55456 listeners. The parent received explicit
all-child release before this guide-only edit on a separate evidence branch.
The delivery branch remains frozen at `c94c04106`; failed outputs and all earlier
artifacts remain preserved.

## Source-only fixture correction after the first attempt

The first allocation at `c94c04106` passed MCP-manage 11/11 but stopped on
TS2345 in the new worker no-team fixture; its full failure/release evidence is
preserved independently on `f742ed699`. The fixture now reuses its context's
already branded organization ID instead of rebuilding it from a plain string.
This single-field correction adds no cast or production change. All twelve production
blobs and API/MCP test/task inputs remain `c94c04106`-identical.

The unchanged MCP 11/11 proof remains accepted at its original inputs. Pending
separate parent review/freeze and allocation, select only API/worker
`test:app-recovery-delivery`, then their normal typechecks and matching worker
prerequisite build. These missing checks remain **UNRUN** for the corrected
candidate; the source-only correction performs no runtime operation or retry.
