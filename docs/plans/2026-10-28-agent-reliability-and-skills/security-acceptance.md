# Reliability security acceptance

This review covers deterministic campaign isolation, immutable historical
readback, local protocol diagnostics and retained skill source authority. It
does not establish live provider behavior, authoritative usage settlement,
deployment or the new paid campaign's admission.

At reviewed integration `95ccd00309`, production campaign preparation, new
attempts and subsequent turns remain held. The installed canonical protocol
has no positive complete-exposure capability. No policy-ready row, finite cap,
generic paid authorization or deterministic fixture result removes that hold.

## Ownership and reviewed source

The API owns campaign creation, lineage and permanent attempt claims. The
existing inference runtime owns provider parsing and diagnostics. Knowledge
owns published skill releases and policy decisions; the worker retains and
rechecks their source receipts. These remain machine-only evaluation paths
under the existing administrator Models surface. No new UI, grant, credential
store or identity authority is introduced by this security tranche.

The independent source review inspected these supplied commits:

| Commit | Boundary reviewed | Source finding |
| --- | --- | --- |
| `85251f272e` | Campaign and attempt ownership | Resource reads include organisation, selected team and creating person. Lineage references use the same scope. Unique attempt claims are permanent. |
| `04affdf38c` | Campaign history | Fresh authority precedes the scoped list and count. Summary projection excludes the selector plan, manifest and attempt contents. |
| `e85ae8b6` | UOA availability | Read recovery retains an absolute deadline; one-use token exchanges remain outside GET retry. Current authority and exact-team checks remain required. |
| `9b60296c` | Runtime revision | Revision evidence comes from verified image metadata; a caller cannot name it in campaign input. |
| `7b6fe829e8` | Protocol diagnostics | Capture is an explicit local dependency. The sink catches callback failures. Unknown tools and oversized fragments omit argument bytes and mark evidence incomplete. |
| `4a774f633c` and `024a9da126` | Skill metadata | Retained metadata binds skill ID, exact release and metadata hash. Current publication, review and agent policy are rechecked. |
| `fc3d6a6f` and `f801e47c` | Skill behavior evaluation | Real database fixtures own excluded, withdrawn and always-loaded trajectories. Those tests remain distinct from this tranche. |
| `cfc7521ba1` | Integrated finite funding | Preparation binds the persisted campaign ID, birth, original human and selected team to a typed canonical policy receipt. Client bodies cannot choose that authority or native scope. |
| `73d6b8427b` | Trusted usage evidence | Complete invocation and dispatch sets plus exact actual-cost strings are required before paid usage settles. |
| `d4a915937e` | Evidence retention | Content-parent foreign keys are removed; trusted append locks and rechecks the live owned parent while existing evidence remains immutable after content deletion. |
| `95ccd00309` | Independent exposure authority | Production has no positive exposure authority. SCRIPTED positives require identity pairing with both injected synthetic inference and budget adapters plus an exact context hash. Scope denials still precede that gate. |

For skill metadata, `context-source-authority.ts` sends a retained
`platform_skill_release` receipt to `authorizeRunSkillMetadata`. That function
requires the run's admitted ID and exact release, validates the release and
metadata hash, then calls `assertAgentSkillAllowed` with the current
`context.agent.id`. A globally published skill therefore does not bypass the
same agent's current exclusion. Body receipts retain their separate
`platform_skill_version` checks. `catalogue_skill` and
`platform_skill_release` are present in the personal-input adapter and receipt
schemas. Metadata exposure does not claim a document body read.

`context-controller.ts` installs the same source check for provider boundaries,
capture and context restoration. This is source evidence; the centrally run
worker regressions must establish the corresponding execution outcomes.

## New negative regressions

| Test file | Refusal proved by the authored assertions |
| --- | --- |
| `api/test/tool-group-evaluation-security.test.ts` | Foreign organisation, selected-team and creator campaign/attempt IDs cannot read, prepare, reconcile or dispatch. History data and totals exclude those campaigns in both paging directions. Those denials occur before additional signing, model or budget admission. Foreign lineage creates neither a campaign nor an attempt. An unplanned selector cannot spend. Started and unknown legacy receipts retain their original evidence when runtime and spending policy change. Strict client contracts reject actor, native-origin and budget-scope overrides. Reconciliation projects the safe DTO without private proof or cost. |
| `worker/src/run/execute/personal-input-security.test.ts` | The 512 KiB personal-input authority limit fails closed without discarding source restrictions. Serialized handles and provider messages cannot recreate their process-local authority. A personal skill-directory component retains its exact metadata-release receipt and adapter. |
| `packages/runtime/test/provider-protocol-capture-security.test.ts` | Streaming and nonstreaming inference invoke the local capture callback while excluding its private dependency from provider request bytes and invocation metadata. A serialization trap proves the diagnostic object itself is never encoded. |

Campaign creation performs ordinary authority, model and budget admission before
the locked lineage lookup. A foreign lineage may therefore reach those read
checks; it must create no campaign, attempt or provider request. Readback and
dispatch scope denials are checked before any additional expenditure admission.

The tests use synthetic values and existing fixtures. They make no provider,
browser or production request. They do not infer zero spend from a usage row or
turn an unknown historical outcome into a settled one. Replica races, lost
acknowledgements and restart recovery belong to the separate recovery tranche.
Existing protocol tests already cover throwing diagnostic sinks, so those
assertions are not duplicated here.

## Dependent funding and reconciliation checkpoint

The scope fixtures supply `creditBudgetIntent: { limitCredits: '100' }`
and assert that preparation returned `ready` under the shared paired
`SCRIPTED` authority before exercising a denial. Their injected server fixtures
return typed `CampaignPolicyReceipt` values; no test contacts a policy service
or writes a live cap. This prevents a missing cap, malformed readiness callback
or missing fixture authority from satisfying a scope assertion early.

The refusal sentinels deliberately replace `createInference` without re-pairing
the authority. The tests assert that pairing is absent and still require the
specific foreign-scope or unplanned-selector error. Reaching the exposure guard
first would return an exposure error and fail those assertions. Owned
reconciliation and immutable legacy readback remain available without the
positive fixture capability. The client-contract negatives also reject the
new SCRIPTED authority and exposure fields in all four request bodies.

At `cfc7521ba1`, campaign admission persists its native `RunBillingOrigin` in
the same transaction as the real campaign and immutable credit intent. It
creates no `Run` or `run.execute` queue row. The stored campaign ID and birth,
original UOA subject, exact local/UOA organisation and selected team define
the financial tuple; project is explicitly null for the synthetic bank. The
same-ID preparation route accepts only `{}`. Its generation fences late
acknowledgements. At `95ccd00309`, current/root policy readback is necessary
but cannot supply complete exposure authority. Production therefore stops
before canonical policy preparation or paid dispatch with
`EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE`; active enforce/degrade project
caps independently hold this explicitly project-null campaign. No environment
or HTTP field enables a positive authority, and production composition does
not inject the SCRIPTED test dependency. Client schemas reject actor, owner,
run ID, funding-root and policy-scope overrides, including extra fields inside
the credit intent.

Reconciliation accepts only a saved invocation ID and resolves the owned
attempt or legacy record itself. The operational reader source is exactly
`ledger_operational_receipt_v1`; a request cannot supply its reader, source or
proof. The trusted evidence classifier requires `invocationComplete` and
`dispatchComplete`, the exact request and scope, a complete correction chain
and exact actual-cost evidence for paid settlement. Existing worker05 tests
cover the individual completeness and cost refusals.

`reconcileToolGroupEvaluation` constructs its public response explicitly from
`id`, `evidenceSha256`, `resolution`, `observedAt` and `appended`. The new
regression supplies a trusted service result containing private proof and a
provider-cost sentinel, then asserts the exact public projection. It also
checks that the original actor and saved attempt reference reach the service,
and that reconciliation mutates no campaign origin or attempt and dispatches
no inference. This DTO test uses a synthetic service seam, not a live financial
receipt or a claim that usage was settled.

## Retention finding resolved in source

The initial `85251f272e` review found that evidence's `ON DELETE RESTRICT`
content-parent foreign keys, combined with its append-only delete trigger,
would block organisation, team and campaign purges. The additive migration
`20261028230000_evaluation_evidence_retention` in `d4a915937e` removes those
foreign keys. Existing evidence retains scalar source references and its
append-only trigger; content deletion can now cascade independently.

The trusted append transaction uses `FOR KEY SHARE` on the exact live owned
parent, re-reads the saved invocation/usage target under that transaction and
refuses a missing or changed source. It therefore cannot append new
reconciliation after source deletion. The owner added
`api/test/tool-group-evaluation-retention-postgres.test.ts` for campaign, team
and organisation deletion: each case checks retained evidence, refusal of new
append and continuing update/delete denial. This resolves the reported design
conflict in the reviewed source. Execution of those PostgreSQL cases remains
part of root's central verification; this tranche has not run them.

## Verification status

Authored and source-reviewed on macOS. No package test, build, database gate or
live call has run for this tranche. Root schedules the focused Turbo checks on
Maxis with bounded concurrency and a dedicated migrated `DATABASE_URL`, UTC and
the hosted fixture encryption ring. At `95ccd00309`, all three test files are
included in the centrally maintained focused scripts:

- API `test:tool-groups`: `tool-group-evaluation-security.test.ts`.
- Runtime `test:provider-arguments`: `provider-protocol-capture-security.test.ts`.
- Worker `test:platform-skills`:
  `personal-input-security.test.ts`.

Required CI and post-deployment live acceptance remain separate gates. No native
component changed, so this tranche requires no native build or installation.
