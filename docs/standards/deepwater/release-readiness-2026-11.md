# DeepWater release acceptance — November 2026

**Status: scoped local checks passed; Nessie PR, CI and deployment are pending.**
This report records the source review and release checks for the Nessie research
overhaul. Paid-provider quality, live multilingual planner output and customer
statement reconciliation have not been exercised. Fixture and source evidence
must not be presented as proof of those outcomes.

The owning contracts remain the [DeepWater standard](../deepwater.md) and
[research UI standard](research-ui.md). This report adds no API fields, billing
authority, identity store or alternate launch path.

## Sources and scope

Source inspection took place on **dictator**, against these revisions:

| Repository | Revision inspected | Boundary |
| --- | --- | --- |
| Nessie | `48020cd5a0` | Integration base, before the overhaul; implementation changes need final-revision verification. |
| Water | `64f3f162515b8cc67445c0b625e6de145d223b6d` | Fetched `origin/main`, read with `git show`; the main working checkout was stale and was not edited. |
| Ledger | `3697379ee27e03f4c36c51696d29978c6eaefe5d`; contract recheck at `f4f86cf0ab157798bd14389969f57d2fc5cc8e58` | Read-only fetched remote source. The local checkout at `39e381c0d0e906a671d06496031072c76eeb5450` was stale. Neither inspected remote revision identifies deployed Ledger. |

The verified implementation is pushed on isolated branches: Ledger
`83c265d6ff546b2ad1f296faa5c8ff783f16c068` and Water
`c0cd1a86763f685b39f8a044c3640faf37d4a643`. Nessie's fixture is copied from that
Ledger commit and pins its hash. Ledger PR #156 merged as
`0aac83037d329cf1aa985691f7652700ff0d2249`; its production deployment passed
[run 43447343965](https://github.com/UnlikeOtherAI/ledger/actions/runs/43447343965).
Water PR #238 then merged as `7f3c43d1781b3d7056bb439eddcd590caede7648`, after
its required checks passed. Its production deployment passed
[run 43450250027](https://github.com/UnlikeOtherAI/water/actions/runs/43450250027).
Ledger deployed before Water; Nessie's rollout remains pending.

Relevant cross-repository source at those revisions:

- Water: `api/src/services/brief-settings.ts`, `ledger-scope-contract.ts`,
  `brief-planner-prompt.ts`, `api/src/model/hosted-research-config.ts` and
  `docs/plans/2026-09-22-deepwater-in-nessie/contract.md`.
- Ledger: `api/src/services/research-scope-contract.ts` and
  `api/src/services/research-contract.ts`. The hosted research configuration
  is broader than the brief settings; those are separate contracts.
- Nessie: [brief vocabulary](../../../packages/schemas/src/deep-water-brief-vocabulary.ts),
  [research views](../../../packages/runtime/src/deepwater-brief-view.ts),
  [brief host](../../../admin/src/components/features/deep-water/ResearchBriefHost.tsx),
  [research list](../../../admin/src/components/features/knowledge/DeepWaterResearchView.tsx)
  and [Documents guide](../../../web/src/pages/documents.tsx).

The documentation work adds `/docs/documents#deep-research` in all 41 website
locales, using the existing guide renderer and navigation. It covers the
entry points, planning, eight negotiated settings, output choice, live card, saved
results, cancellation, retry and publication. The planner-language change
requires the producer verification recorded below. No native component changed, so native builds and installation
are outside this documentation change.

## Findings that limit release claims

1. **Report language and planner language are different.** Water's inspected
   `brief-planner-prompt.ts` requires plain UK English. A non-English report
   selection does not establish same-language planner conversation. Nessie
   cannot fix that by adding an unsupported language field. The Water patch
   replaces the forced language with a model instruction to follow the
   conversation independently of report language. Producer prompt and contract
   tests passed; live multilingual quality remains unproved.
2. **Dissertation requires the complete contract extension.** The inspected
   Water and Ledger bases supported seven brief settings. This change adds
   `report_length: standard | dissertation` as the eighth, using Water's existing
   composition mode. Nessie implements the control and sparse setting mapping;
   the Water and Ledger patches are applied on isolated branches. Ledger's
   owning exporter generated the expected three-tool change, now pinned in
   Nessie to the verified Ledger commit. Water's Docker-dependent checks passed;
   Nessie's final MCP comparison passed. Ledger and Water deployed in order;
   Nessie's release remains pending.
   The four acquisition depths stay unchanged.
   Categories, thesis depth and arbitrary token-budget controls remain unsupported.
3. **A chosen setting is not an unconditional planner lock.** Water's prompt
   allows `override_locked` after explaining why the choice would defeat the
   request. Preserve explicit edits and show the resulting brief; do not
   promise that the planner can never change a choice.
4. **No exact length guarantee follows from chapter detail.** Water's chapter
   settings affect evidence and composition budgets. The inspected source
   derives chapters from pillars; `maxSections` is explicitly obsolete there.
   Do not convert settings into a promised word/page count or reuse that old cap.
5. **Public user guidance was missing.** At the base, engineering documentation
   described the journey, but the website Documents guide had no DeepWater
   section. The new section closes the documentation gap; it does not establish
   that every described runtime path passed.
6. **Published-only reads retain their disclosure boundary.** Document
   metadata stripping stays intact. Those readers use safe rich text without
   specialised research citations; they must not fetch the original research
   artifact to recover a marker or source panel. Test both authorised research
   reading and published-only document reading separately.
7. **Charts remain a separate acceptance gap.** The existing standard says
   unsupported `report-visual` fences remain escaped code. A formatted report
   with citations is not proof that Water's interactive chart/map output is
   rendered in Nessie. Verify or explicitly retain this limitation.
8. **Some notification gaps remain outside the recovery patch.** Progress
   queue failures now retry, and known stale brief revisions retain a fast
   watch cadence. A post-commit realtime publication failure still has no
   durable retry. A newly settled scope response with `brief: null` also lacks
   per-turn proof that the transcript was read; an older fully-read brief can
   appear current until a later refresh. Do not claim lossless live updates.
9. **Cancellation does not wake the requesting agent.** The existing delivery
   schema has no cancelled-completion wake kind. An acknowledged cancellation
   retains an already saved summary. Scope-discovered cancellation now records
   pending status reconciliation so a lost launch can recover summary stages
   without reopening the research. This does not backfill historical stranded
   cancellations. Automatic agent continuation after
   cancellation remains unverified and is not supplied by this change.

## Dissertation rollout

Deploy **Ledger, then Water, then Nessie**. The old Ledger validates Water's
seven-setting snapshots strictly and rejects the extra setting returned by the
new Water. The new Ledger accepts an old Water snapshot as standard report
composition without adding defaults to sparse requester edits.

Between the Ledger and Water releases, existing briefs work, but a caller
explicitly sending `report_length` receives an upstream refusal from old Water.
Keep that interval short. Nessie must use the generated tools export from the
final Ledger commit and ship only after both upstream releases support it.
Existing Nessie connectors then use the normal Update action to refresh their
contract while retaining tool identities and current grants.

Remove Nessie's new control before reverting an upstream release. Once any
brief stores or locks `report_length`, an old Water cannot read it: recover
Water by rolling forward. Reverting Ledger while Water still returns the
eighth setting also breaks brief reads.

Water includes its planner prompt and tools in each round's checkpoint
identity. A planner turn crossing this prompt change may repeat its open round
as a fresh Ledger-metered attempt. This change does not alter checkpoint or
metering authority. The generated fixtures and runtime gates must confirm the
source-reviewed rollout assumptions before release.

## Choices to exercise

Three controls stay visible; Report detail edits two negotiated settings. Four
more controls belong under Advanced. Source languages, report
languages and website interface locales must not be conflated.

| Choice | Integrated contract (rollout pending) | Acceptance requirement |
| --- | --- | --- |
| Research depth | `light`, `standard`, `deep`, `heavy` | Selection survives planner reply, revision reconciliation and launch; the executed depth matches the accepted brief. |
| Report detail | `brief`, `standard`, `detailed`, `exhaustive`, `dissertation` | Dissertation chooses exhaustive chapter depth plus dissertation composition; other presets choose their chapter depth plus standard composition. Vary independently of acquisition depth; inspect coverage and qualifications rather than asserting an exact length. |
| Report language | `en`, `cs`, `es`, `de`, `it`, `zh`, `ja`, `fr`, `pt`, `ar`, `ru`, `ko` | Selected language reaches launch and the saved output. Arabic reading order and Chinese/Japanese/Korean typography need visual evidence. |
| Search quality | `standard`, `premium` | Advanced choice round-trips without substituting an unsupported search-provider control. |
| Source languages | Shared `DEEP_WATER_LANGUAGE_CODES` list (83 codes) | Empty selection and multiple selections work; duplicate/unsupported values are handled consistently with Water. Planner language is not derived from this list. |
| Recency | `any`, `day`, `week`, `month`, `year` | Selected value survives launch; the report does not invent dates for sources. |
| Writing style | `standard`, `scientific`, `literary`, `newsweekly`, `plain`, `narrative`, `explanatory`, `executive` | Every supported choice remains reachable and persists; assess prose on completed output. |
| Output, separate from settings | `full`, `summary` | Summary-only does not schedule or imply a missing final report; full output may expose a verified summary before completion. |
| Public publication, separate from settings | Person's opt-in, off by default | Published output is public only after explicit choice; an agent's brief does not gain a public toggle. |

Deterministic coverage should enumerate every supported value, including
unknown-value refusal. For real-provider quality checks, use a recorded,
bounded set of questions: a factual comparison, a current-events question,
a technical explanation and a broad multi-chapter question. Include contrasting
depth/detail choices, full and summary output, English, Czech and Arabic, plus
at least one CJK report. Add other languages when claiming their quality.

For each completed sample retain the accepted brief, producer revisions,
output language, actual report length, source coverage, unsupported claims,
missing qualifications and final artifact receipt. A longer report alone is
not a pass. A report-only regeneration reusing evidence can test composition;
it cannot establish fresh-gather quality or speed. Queue time, execution time
and import time need separate measurements before making a speed claim.

## Release acceptance matrix

These rows define acceptance; the verification record below identifies completed
checks and their exact limits. A fixture pass is not a live-provider pass.
Record failures and blockers against the same row; do not replace a stuck live
item to make a check appear successful.

| ID | Person's task or failure | Required observation | Evidence boundary |
| --- | --- | --- | --- |
| R01 | Open research from chat, a reply thread, Threads inbox, an agent/person drawer and Docs → Research | Same brief surface; correct origin and reply root; Back/reopen preserve location. Team-off, update-needed and unread readiness give the right remedy. | Desktop and phone user flow, then real API readiness. |
| R02 | Write a question and background; answer the planner and tap a suggested answer | Correct author and question context; working state ends when reply settles; failed turn can be sent again without a duplicate paid turn. | Browser fixture plus live planner transcript. |
| R03 | Change visible and Advanced settings, edit/reorder pillars, then reply/start | All eight settings and ordered pillars reach the authoritative brief; changed choices survive conflicts and reload. Report-detail presets intentionally choose both keys; unrelated omitted defaults never acquire locks. | Schema/DTO tests, request receipt and live accepted brief. |
| R04 | Reload after a lost create, reply or launch answer | The same body uses the same action key; one brief, planner turn or launch exists. A genuine new action has a new key. | Database-backed tests plus real supported interface. |
| R05 | Receive planner reply in the requested conversational language | No hardcoded-English answer when the requester expects another language. Report language remains independent. | Water prompt and contract tests passed; live multilingual planner quality remains unverified. |
| R06 | Follow research without leaving the conversation | Existing card changes in place; independent stages can overlap; no invented percentage or advancing stage from elapsed time; no duplicate progress messages. | Signed event → API → worker → realtime → visible card. |
| R07 | Lose websocket connectivity, miss a frame, receive duplicate/out-of-order events | Reconnect/gap restores the latest authorised view; stale events do not roll it back; another team or private draft is not disclosed. | Realtime and database checks plus browser disconnection/recovery. |
| R08 | Close/reopen a running brief or switch tabs | Current status appears without repeated status polling; a terminal result does not retain a running clock or planner spinner. | Browser network capture and final state. |
| R09 | Read early summary, full report and sources | Saved summary opens while final work continues; citations retain explicit source numbers; links and download bytes match the saved artifact; no fabricated source details. Published-only readers retain stripped metadata and safe rich text without a specialised citation panel or original-artifact fetch. | Report reader on desktop/phone, published-only access and authorised artifact readback. |
| R10 | Encounter partial, truncated, empty, missing-source or failed output | Output is labelled honestly; no summary presented as full success; empty source lists and unsafe links cannot create misleading source actions. | Fixtures and a recorded producer outcome where available. |
| R11 | Cancel while opening, drafting, researching, composing or importing | Pending stop remains pending until acknowledged; refusal offers an appropriate next action; no duplicate cancellation, final reply or agent wake after acknowledged stop; saved summary remains. | Worker/runtime database races and browser outcome. |
| R12 | Retry after temporary import failure or changed authority | Import retry saves the existing report, does not relaunch; revoked original authority cannot be renewed by silently rebinding an old run to a new login. New research is a separate action. | Original-proof tests, file/page receipt and visible recovery. |
| R13 | Copy Markdown or download report/sources | Success is shown only after success; clipboard refusal permits manual copy; large reports can still download; unauthorised artifact reads disclose nothing. | Browser actions and API access tests. |
| R14 | Open result from another team, inaccessible conversation or another person's draft | Access fails closed, including lists, artifacts, event refresh, destination import and agent wake. Admin status does not make all team content public. | API/runtime authority tests and signed-in role checks. |
| R15 | Request public publication or research through an agent | Person's opt-in is preserved; agent cannot make research public; origin, requester and agent provenance are not taken from caller-supplied identity fields. | Launch contract and actual visibility readback. |
| R16 | Compare usage after planner turns, research, retry, cancellation and status reads | Ledger records raw usage once for actual work; UOA rates it; Nessie operational connector events do not become a second bill or double-count tokens. Control-plane reads do not invent paid generation. | Receipts correlated with UOA statement; never infer totals from local event counts. |
| R17 | Read the revised UI at 1280 and 390 px, with keyboard and long translated text | Clean cards, useful information only, visible actions, no clipped controls, usable focus and sources sheet. | Matching base/final screenshots and interactive checks. |
| R18 | Find and read website guidance | `/docs/documents#deep-research` is present in all 41 locales; English and German at 1280/390 px render headings, lists and emphasis without overflow. | Translation gate, scoped web lint/build and rendered pages. |
| R19 | Select Dissertation, reload, reply, release the choice and launch full or summary output | Both report-detail keys survive conflict/reload and keep stable retry identities. Planner changes become visible; release clears both choices. Full output reaches Dissertation composition; summary never queues it. | Nessie browser/DTO checks plus Water/Ledger contract and dispatch tests; live report quality remains separate. |

## Visual review decisions

An Opus first-time-user review inspected eight matched base/implementation
captures at 1280 × 844 and 390 × 844. It prompted these changes: Start names the
full report or summary choice; enabled public publication remains visible in
the pinned action area; setting attribution uses no padlock and explains the
planner's override; desktop pillar controls share their input row; the saved
report link is the primary action. Updated captures and interactions passed on
the third integration snapshot. The final Opus review viewed all 20 selected
Before/After images and three supplementary captures after Dissertation and the
code-viewport fix. It found no release-blocking product defect. Its evidence
finding was addressed by replacing the repetitive progress row with matching
launch-options views, including format and enabled publication. The parent
inspected those replacements and the final reader retakes. Compact desktop
citation spacing passed while preserving 44 px coarse-pointer targets.

Some suggestions were deliberately not adopted:

- Keep the shared dialog's single scroll area. Introducing independent column
  scrolling adds a second navigation behavior; the existing flow must remain
  usable with keyboard and phone scrolling.
- Keep producer progress notes. The generic gathering fixture repeats the
  stage label, but actual notes carry changing research details. Hiding them or
  classifying their meaning by string matching would lose the requested live
  updates.
- Keep explicit download formats and “Copy markdown”. That action copies
  Markdown, not plain report text. Secondary downloads may wrap while retaining
  their targets and accurate labels.
- Keep separate fallback-summary and truncation notices: each condition can
  occur independently, and both matter when they occur together.
- Keep the short “Advanced settings” label. The expanded section names each
  supported option. Verify all options and bottom-of-brief controls through the
  browser, without expanding the selected PR gallery for every scroll position.
- Keep independent unsent-setting notices: they distinguish local changes from
  stored choices and disappear when sent. Send or Start carries those changes.
- Keep code literal and horizontally scrollable. Keyboard and nested-container
  geometry checks establish access to the full line without moving the document.
  Citation selection continues to identify its source in the adjacent panel or
  phone sheet; additional selection styling is not required for this release.

The touch-enabled probe confirmed 48 px depth choices. The 32 px measurement
from a mouse-only narrow viewport was not a touch failure; no shared primitive
change was made.

## Documentation checks on dictator

The documentation candidate is based on the Nessie revision above. On
13 November 2026 these lightweight checks passed:

- `pnpm lint:translations`, including the website catalog shape, markup and
  placeholder checks for all 41 locales.
- `RELEASE_NOTES_BASE=48020cd5a0 pnpm lint:release-notes` (format and immutable
  entry gate; three script tests passed).
- `git diff --check`.

Translation structure is verified; it is not a substitute for native-reader
review or rendered-page checks. Targeted `pnpm exec eslint
web/src/pages/documents.tsx --max-warnings 0` could not run because this
worktree has no installed `eslint` (`ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`).
No dependencies were installed. The expanded release note describes the
planned integrated PR behaviour, not verified runtime outcomes; it must be
reconciled with the final implementation before publication. Central web
verification subsequently passed as recorded below, including the final
Dissertation guide wording.

## Integrated verification record

All central execution below ran on **Maxis C:** with an isolated checkout.
Database gates used a dedicated migrated PostgreSQL 16 database, UTC and the
test encryption fixture. Upstream research responses were deterministic; no
paid-provider launch or customer statement reconciliation is claimed.

| Snapshot / component | Observed result | Limit |
| --- | --- | --- |
| Third UI snapshot, before Dissertation | Admin 161 tests; schemas 43; MCP 19; runtime 104; worker 205; API 45; document recovery 19. Each passed with zero failures or skips. | Superseded code needs affected checks repeated. The old MCP pass does not cover `report_length`. |
| Authority follow-up, before Dissertation | Runtime 105 tests passed with zero failures/skips. Worker initially passed 218/219; its sole failure used an invalid project-visibility fixture enum. The corrected case passes in the candidate below. | Includes captured original-actor and cancelled-status reconciliation changes, not the new brief setting. |
| Dissertation candidate `5d40408f` patch | Schemas 44, admin 168, runtime 105, worker 219 and API 65 tests passed with zero failures/skips. Coverage includes original authority, cancelled-summary recovery, public-source access, connector activation/upgrade and agent access. Scoped JS/TS lint, raw UI-copy, translations and release-note checks passed. | Producer contracts, remaining lint/typecheck/build gates and final browser acceptance still pending. The shorthand identifies the patch SHA-256, not a Git commit. |
| Pinned candidate `9f6d4f65` and launch guard delta `f5fb2e6e` | MCP 19 and document recovery 19 passed. The launch guard passed two workspace render cases, scoped lint and the 170-test admin gate. Standalone Dissertation rendering passed 3 cases. Scoped lint/typecheck/build passed for schemas, MCP management, runtime, worker, API and admin; reader harness lint passed. Web lint/typecheck/build passed 21 tasks. The runner correction passed two regressions and lint, and is integrated. | Final browser evidence continues. Empty explicit selections now fail before Node can run its default suite; the unintended run before this correction is not counted as evidence. |
| Grant-fixture CI follow-up | Expanded worker gate passed 220/220 and API gate 76/76 on Maxis, with no failures or skips. Scoped ESLint and worker/API typechecks passed (86 Turbo tasks). Designer grant and API access fixtures now seed owning manifest schemas; all three join the focused gate. | Test fixtures and coverage only. The first CI Build attempt received a runner shutdown signal; the updated commit requires fresh CI. |
| API manifest-consumer follow-up | Expanded API gate passed 78/78 with no failures or skips after updating the consumer assertion to manifest 0.4.0. Scoped ESLint and API typecheck passed (86 Turbo tasks, 84 cached). | Test expectation and focused coverage only; no product or screenshot changes. |
| Final brief and stages journeys | The main brief E2E passed at 1440/390 and the dedicated Dissertation journey at 1280/390, including selection, reload, reply, paired release, planner changes, full launch and summary lost-start replay. All 20 stage-preview states passed. | Deterministic transport; no live research quality claim. |
| Parent manual final brief | At 1280 and 390, Dissertation remained independent of acquisition depth. Czech report output and German sources, premium search, past-year recency and scientific style were selectable. Releasing Report detail restored standard; summary composition notice, sticky public-publication notice and Start summary agreed. Sending entered the planner-working guard; no horizontal overflow. | Actual components through the fixture gateway. The deterministic planner was left pending; this does not establish live translated output. |
| Final saved-reader browser follow-up | Full-success API/importer/reader journey passed both widths. After the shared-code fix, phone report width is 358/358 and page width 390/390; code remains independently scrollable at 356/414. ArrowRight moves only code, ArrowLeft restores zero, and all ancestor horizontal offsets stay zero before/pin/close. Reader render passed 3 cases; message/attachment tests and affected admin lint/typecheck/build passed. | The earlier code overflow is fixed. Source selection, saved edits and RTL passed with deterministic upstream and isolated local authority. Final visual review remains pending. |
| Brief and stages browser journeys, third UI snapshot | The full brief journey and 20 stage states passed. Touch depth choices measured 48 px; no horizontal overflow. | Mock upstream transport; Dissertation journey pending. |
| Saved Documents journey, third UI snapshot | Real API/importer and canonical HTML storage opened in the citation reader at 1280/390. Noncontiguous source 18 selected correctly; table/code/link structure survived. Editor entry and a supported saved Arabic edit/reload passed. | Isolated local authority and deterministic upstream, not production. Base comparison uses exact-base admin against the same fixture API body. |
| Parent manual final saved-reader inspection | Chat result opened the canonical Documents route. Source 18 selected only its reference; All sources showed both. At 390 px, ArrowRight moved only code to scrollLeft 40; the report stayed at zero. An ordinary editor table-cell change survived Done and reload, with the table and four citation controls retained. Report geometry stayed x16, width/scroll 358/358; no root overflow. | Real API/importer/editor with isolated local authority and deterministic upstream. Narrow shared preview uses a mouse; the verifier separately proved 44 px coarse-pointer citations. |
| Website guide, before Dissertation wording | EN `/docs/documents#deep-research` and DE `/de/dokumentation/dokumente#deep-research` rendered at 1280/390 with zero page errors/overflow; manual EN desktop/DE phone inspection passed. Web lint/typecheck/build passed 21 Turbo tasks and prerendered 2,214 pages across 41 languages. | Final guide wording needs a scoped recheck. |
| Final website and citation follow-up | Final EN/DE Documents guides passed at 1280/390 with correct language metadata and zero page errors/overflow; ordinary consent controls were used. Web build generated 2,214 pages in 41 languages. Citation lint/admin build passed; final saved-reader journeys passed at both widths with 11.328×24 px desktop markers and 44×44 px coarse-pointer markers. | The external preview helper initially served homepage HTML at the slashless Documents URL, causing React hydration errors. Serving the actual prerendered Documents HTML resolved them; a previously suspected consent cause was not established. |
| Ledger implementation and tools exporter | 32 pure tests, 65 database tests and 3 real-MCP endpoint tests passed. Lint, typecheck, API build, migrations and seed passed. The generated fixture and comparison passed; SHA-256 `676ffdb55403b29acefbc219f214cc209a1a27a98760ea306d14d2cd92cb89eb`. Only the three mutation tools gain `report_length`. | Pushed commit `83c265d6` is pinned in Nessie; the final 19-test MCP gate and Ledger deployment passed. Upstream Water was deterministic in the MCP tests. |
| Water implementation and scope exporter | 72 pure tests, API lint, root lint, typecheck and build passed on Maxis. The fixture exporter and comparison passed; SHA-256 `afa2f07bf529ec95f43e44ed5dc7b75319b0163e21fc9f33d3dc3ade3e92a64c`. Full CI on `c0cd1a86` passed all four shards: 3,546 tests passed, two existing skips in `research-silent-failures.test.ts`. | All six locally blocked Docker suites ran and passed in CI. Production rollout and live multilingual output quality remain separate. |

Maxis has no Docker daemon or CLI, and WSL is not installed. Water's five
planned testcontainer suites and adjacent `ledger-scope-chat.integration`
therefore could not run there. The existing
`API tests` workflow (`.github/workflows/api-tests.yml`, four Ubuntu shards)
ran against the exact pushed Water commit after local gates passed:
[run 43445586634](https://github.com/UnlikeOtherAI/water/actions/runs/43445586634).
All four shards and its aggregate `API test suite` check succeeded. The logs
confirm each named suite ran, including the new persisted-report-length and
summary-launch cases. No local pass or skip substitutes for that CI evidence.

Durable local evidence is under
`/Users/dictator/.nessie/testing/deepwater-release-eaa09750` on dictator and
`C:/Users/ondre/.nessie/testing/deepwater-release-eaa09750` on Maxis. The selected
before/after set is limited to 20 images. Final evidence and source manifests are
under `/Users/dictator/.nessie/testing/deepwater-final-9ab3390e` and the matching
Maxis evidence directory. All 182 changed source files matched both hosts before
this final report update; the report is rechecked separately. Scoped JS/TS lint,
raw UI-copy, translations, release notes and affected package quality passed.
Upstream pins and local results are recorded above. Nessie PR checks and its
production promotion remain pending.

## Verification handoff

Heavy builds, tests and servers belong on **Maxis C:** after a load check,
coordinated with the integration owner. No such job was started by the docs
workstream. Browser fixture checks are recorded above; signed-in production,
real-provider research and UOA statement checks remain unclaimed.

Use the current task diff and the [testing standard](../testing.md) to select
checks. Existing coverage includes:

- `packages/schemas/src/__tests__/deep-water-briefs.test.ts` and
  `packages/mcp-manage/test/deep-water-ledger-contract.test.ts` for contracts.
- `admin/test/deep-water-brief-edits.test.ts`,
  `deep-water-brief-sent-action.test.ts`, `deep-water-research-navigation.test.ts`,
  `deep-water-research-stages.test.tsx` and `research-report.test.ts` for UI state.
- `worker/test/db/deep-water-research-event.test.ts`,
  `deep-water-brief-action-cancel.test.ts`, `deep-water-delivery-crash.test.ts`,
  `deep-water-summary.test.ts` and runtime viewer/retry tests for durable outcomes.
- `api/test/deepwater-artifact-routes.test.ts`,
  `deepwater-research-events-postgres.test.ts`,
  `deepwater-operational-usage-summary.test.ts` and
  `deepwater-local-cost-retirement-migration.test.ts` for admission and accounting.
- Existing `@nessie/admin` `test:e2e:research-brief` and
  `test:e2e:research-brief-real` journeys. The latter's documented fixture
  limits do not prove a fresh live launch or Ledger/UOA settlement.

Database-backed checks must use the supported Turbo path with `DATABASE_URL`
set. The integration record must name the tested revision, host, command,
result and skipped coverage. Keep screenshots and other durable evidence
outside worktrees and the repository, then embed representative matched
Before/After pairs in the PR within the existing 20-image limit.

Before marking the release ready, replace the unrun runtime rows with linked
current evidence or explicit retained blockers. A green build, merged PR or
published image alone does not satisfy this matrix.
