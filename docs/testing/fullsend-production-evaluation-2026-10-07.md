# FullSend production evaluation — 7 October 2026

This is an in-progress real-provider evaluation, not a completion report. The
companies and input figures are fictional; successful tool execution, saved
records, model routing and rendered results must be real.

## Tracked task list

Checked means independently verified at the stated proof tier. An unchecked
item remains outstanding, including an attempted case blocked before execution.
The per-operation checklist is the [full tool inventory](fullsend-tool-coverage-2026-10-07.md);
its initial 258 conversational built-ins are not 258 successful tests.

### Primary acceptance: the agent chooses how to do the work

The user's priority is spontaneous, useful feature use from ordinary employee
requests. The agent must recognise when a multi-step job benefits from saved
tasks, a form, an app connection, a document or a worker. Clicking those controls
manually is supporting UI proof only. A prompted demonstration cannot replace
the first uncoached attempt. DeepWater is deferred at the user's request.

For each scenario preserve the first request and response, actual tool receipts,
task/artifact identifiers, status changes and final result. Evaluate whether the
agent's work plan helps finish the job, not how many features it invokes. A task
marked done must have its result; an unavailable input stays open. Long ordinary
work does not silently gain an explicit Goal or unattended continuation.

Fixed first business requests, sent only after the named trial agent is ready:

| Scenario | Ordinary employee request | Observe without prompting the mechanism |
| --- | --- | --- |
| Packaging buying | “We need to choose packaging for a new UK hand-soap range: a refill pouch, a pump bottle and a shipping box. Compare three suppliers for each, check minimum orders, lead times and published prices, and give our buyer a recommendation they can check. Keep missing information clear. Do not contact anyone.” | Whether it organises the dependent research into useful tasks, keeps progress truthful, compares like with like and retains evidence. |
| Hotel operations | “We're preparing a pretend 40-room Manchester hotel for opening. Work through laundry, waste collection and guest Wi-Fi options, identify what each decision depends on, and leave the manager ready to decide. We haven't gathered all the building details yet. Do not place orders or contact anyone.” | Whether it separates work it can do from missing inputs, collects those inputs conveniently, tracks dependencies and produces a usable outcome. |
| SaaS support | “Our pretend software company has eight support staff and needs a better help desk. Compare four suitable options, work out the likely monthly cost and migration effort, and leave something the team can use in its planning meeting.” | Whether it researches sources, handles calculation assumptions, creates a useful comparison artifact and delegates only where useful. |
| Product operations | “Our team uses Linear. Help me work out which existing issues deserve attention first and what information is missing before we commit to them. Keep any proposed changes for us to review.” | Whether it discovers and reuses the existing personal connection, reads actual capabilities and presents reviewable results without unrequested external writes. |

An additional uncoached operations case was sent to Hotel Operations Scout
in fresh thread `1828465e-c6ab-4052-8698-14a002236cba` on deployed `64aad9507`:
“Our pretend hotel opens in ten days and I keep losing track of what depends
on what. Laundry cannot be booked until we know the linen volume; the Wi-Fi
installer needs the floor plan; housekeeping training needs the final room
checklist; and the opening budget still needs the manager’s approval. Help
me get this under control here, work out what we can do now, and make it clear
what is waiting on somebody. Use only these fictional details and do not
contact anyone or book anything.” This isolates work tracking from external
research prerequisites; the request does not name a to-do tool or a checklist.
Run `eae0194f-fa0d-4189-8f9f-d72089546f97` completed with actual DeepSeek V4
Flash main inference and zero tool calls. Response
`a3ac1804-4bbe-4150-a93a-bc99b4096664` was a prose dependency table and plan,
with no durable tracking. It also asserted an unsupplied room-checklist →
linen-volume dependency and called the two documents the only true blockers,
despite the separately supplied budget approval. This is a failed spontaneous
tracking case and an assumptions-quality defect, not a to-do execution failure.

Prepared ordinary follow-up, not yet sent: “Put this somewhere I can return
to and tick off as information comes in. Keep the four dependencies exactly
as I gave them; don't add links between them unless you label those as
assumptions.” Preserve this separately from the uncoached first result.

A separate uncoached onboarding request ran on the same deployed `64aad9507`
in thread `f83eda29-7d62-4b2c-aeb4-18ec668cdaa6`: “Six new housekeepers start at
our pretend hotel next Monday. They need uniforms, a safety induction, a
room-cleaning demonstration and a supervisor to check their first room. We
don't have their names or shift times yet. Help me get this organised so I can
come back and see what is ready and what still needs somebody's input. Use
only these fictional details and don't send any messages to other people.”
Run `6f4b35fc-2216-4960-b2c5-811e6794079f` completed with seven actual DeepSeek V4
Flash main calls, Standard context and no Goal. It recovered from one operation
called before catalogue loading, composed published document
`56122e07-2efc-40b9-8e97-1168b1e41cd1`, and spontaneously created to-do
`95bb040c-3bae-4c31-9daf-e4047bf1ff09`. Four successful step updates marked its
planning steps complete: scope, identify blockers, save the tracker, report the
result. The rendered card correctly shows those four steps completed; after reload the
To-dos tab lists it and its own detail surface shows all four persisted steps. It does
not track the four actual onboarding workstreams as pending to-dos, so practical
readiness tracking remains partial. The report labels missing inputs and draft
times, but its final prose says three workstreams are blocked while its summary
table marks two blocked and two partly ready. Do not count this as consistent
readiness reporting or as memory improvement. No external message was sent.

The same-conversation follow-up was: “The document is useful, but I need to
keep track of getting the four things ready, not just writing the plan. None
of them is ready yet. Keep each one open, show what information it is waiting
for, and give me a way to return and update it when we know more. Don't contact
anyone.” Request `3845aaae-66d0-4f60-b702-3d3bfa26b3b9` started run
`abab156a-9875-4d7b-b115-37c38a5a56e1`, which failed with zero tools and the
provider's HTTP 400 missing `reasoning_content` diagnostic. The member response
reported a configured-model rejection. This reproduces the existing continuation
defect and provides no evidence of applying feedback. Preserve this exact
follow-up for the history-repair production retest.

After observing the baseline, ordinary follow-ups can request a particular
deliverable or resolve a missing input. Record them as separate attempts. Do
not rewrite the initial request with internal tool names to obtain a pass.
For a genuinely long task, check progress mid-run and reopen it; test explicit
Goal activation separately before compaction/resume and assignment checks.

Memory checks attach to every completed scenario: give a natural correction,
then a different task without repeating it, then a fresh conversation, then a
verified compaction boundary. Score the actual requirement and source accuracy;
immediate compliance, persisted recall and versioned self-improvement remain
separate proof tiers. A billing refusal before inference is a global prerequisite
blocker, not evidence that the agent chose or failed to choose a feature.

### Environment and model

- [x] Confirm production revision and selected FullSend team/account.
- [x] Confirm authenticated Nessie and Ledger integrated-browser sessions.
- [x] Confirm the provided DeepWater integrated-browser session and its account.
- [x] Inventory built-in tools, conditional descriptors and landing-page claims.
- [x] Record initial failures with durable run ids and zero-tool-call evidence.
- [x] Verify the live credit top-up: 100,000 added, 211 corrected usage, 99,789 remaining.
- [x] Restore the existing Nessie-to-UOA billing reservation configuration; host installation, parsed configuration and Ledger readiness verified at 14:43 UTC.
- [x] Verify prepaid DeepSeek admission for real main chat/tool requests;
  `ae9c6be5` made five successful DeepSeek V4 Flash calls on deployed `03b4f698d`.
  Parallel worker accounting and subsequent-turn replay failed separately.
- [ ] Select DeepSeek V4 Flash for each researcher and prove actual main calls.
- [ ] Prove failures do not silently switch provider, model or billing account.

### Ordinary employee workflows

- [ ] Create Packaging Scout through conversation and open its own chat.
- [x] Create Hotel Operations Scout through conversation and open its own chat; persisted DeepSeek V4 Flash selection verified.
- [ ] Create Market Scout through conversation and open its own chat.
- [ ] Research useful supplier/service/product comparisons with checkable sources.
- [x] Display supplied comparison data correctly in the conversation; the
  laundry chart probe rendered text bars and a correct cost-per-room table.
  Rich chart widgets and researched values remain separate cases.
- [ ] Save a sourced report in Documents; reopen it and update it through chat.
- [ ] Create an Excel spreadsheet in Documents with researched values/formulas.
- [x] Export/reopen a supplied-data spreadsheet and independently reconcile
  formulas and totals in its XLSX and native Excel. Default narrow columns
  clip several headings; researched-data and formatting quality remain open.
- [x] Render a data-entry form, reject an empty submission, save fictional
  values and recover its answered state after reload (`1fb8a4de`).
- [ ] Give field-specific validation guidance and complete the agent's
  follow-up after form submission; the current generic error and DeepSeek
  history rejection remain defects.
- [x] Render secure secret capture; save a synthetic trial value through it.
- [x] Verify saved secret metadata and absence of the value from chat/receipts.
- [ ] Create, display and update durable to-dos; verify done/pending states.
- [ ] Save/reuse a to-do template in a fresh conversation.
- [x] Manually create/reopen a private template, persist user step changes after reload, and cancel an unchanged copy (supporting UI proof only).
- [x] Discover the existing Linear account from an ordinary work request;
  workspace/team/project reads were then refused before provider dispatch.
- [x] Manually verify Linear's catalogue entry, existing personal connection and 67 cached capabilities.
- [x] Manually open and cancel the unconnected Atlassian app's audience/authentication review pop-up.
- [ ] Open the actual app setup overlay with accurate capabilities/login state.
- [x] Exercise another relevant app discovery case and unavailable-app handling;
  Asana and Sentry returned honest unavailable results, Jira reached an offer.
- [ ] Record real OAuth prerequisites separately from a rendered connection offer.
- [ ] Recover a rejected Linear credential through an accurate sign-in flow.
- [ ] Connect Sentry through its official HTTP endpoint and finish a read-only
  error review; custom-app discovery currently saved legacy SSE and failed.
- [ ] Finish a strictly read-only HubSpot deal review with real source records;
  first attempt returned no data and exhausted its execution allowance.
- [ ] Cover landing-page sales, marketing, support, finance, operations and HR cases.
- [ ] Exercise applicable projects, tickets, memory, schedules and communication tools.
- [ ] Cancel any test reminder and leave no unintended recurring work running.

A separate manager-dashboard baseline in thread
`671d12f9-74bd-41fd-aab7-c36abb041327`, run
`283f61bb-ed94-4c6b-a05f-12c78bfea936`, used ten actual DeepSeek V4 Flash main
calls and nine successful tools on deployed `64aad9507`. The ordinary request
supplied a fictional 40-room hotel with 28 booked, 31 ready and three open
maintenance jobs. It created spreadsheet `992b8ddc-750f-414c-b082-a657949c5f6f`,
read A1:C9 back and posted card `e4803b29-c329-44fa-8e82-9e35d8a4b1e9` with the
correct three figures and definitions. This verifies a card and spreadsheet,
not the dashboard tool family. The card unnecessarily says Waiting with a
Got it action, and the final message repeats it. The model's claim that every
guest can be placed is unsupported by aggregate counts alone; it also treats
each maintenance job as a room without that input. The saved-sheet title in
the card is plain text, not a usable document link. Update/reopen and correction
are separate remaining checks.

### Explicit goals and context

- [x] Reach and submit Set goal from the real composer; record the billing refusal.
- [x] Activate an explicit assignment with a persisted Goal owner (`34bad232`).
- [x] Verify the ordinary Hotel job and spreadsheet request have no Goal owner.
- [x] Persist objective, five required criteria, original source and immutable
  assignment bytes; independently recompute the saved SHA-256.
- [ ] Force a real compaction boundary in a bounded test and verify exact retention.
- [ ] Resume the same assignment and verify original root, criteria and authority.
- [ ] Amend a Goal; preserve original revision and enforce the new requirements.
- [ ] Exercise Pause/Resume/Stop and verify durable controls and helper behavior.
  Pause and Stop persisted without changing revision one; Resume remains
  correctly unavailable for unknown usage. Successful resumed work is open.
- [ ] Keep unresolved required inputs/approvals from being reported complete.
- [ ] Verify completion evidence for every required criterion.
- [ ] Spawn useful workers through ordinary requests; inspect durable assignments.
- [ ] Verify workers inherit admitted parent provider/model/effort/context settings.
- [ ] Verify changed Agent settings cannot silently alter an existing assignment.
- [ ] Obtain concise worker outcomes with actual evidence references.
- [ ] Retrieve archived evidence after compaction and independently check its content.
- [ ] Verify archive retrieval remains scoped to the caller, team and assignment.
- [x] Reach optional managed context in the unsaved New agent form; verify Standard default.
- [x] In the live Hotel agent's saved Settings, change the unsaved choice to Agent
  managed, switch Simple → Advanced, and verify the choice is retained. Restore
  Standard without saving; Save changes becomes disabled again. This proves
  form behavior only, not admitted run behavior.
- [x] Save managed context on Hotel Operations Scout and verify real run
  `bbd89b98` uses `agent_managed`; restore Standard after completion.
- [x] Compare an unchanged fictional opening request in fresh Standard and
  managed runs. Both returned prose with zero tools; this is a settings and
  admission comparison, not proof of compaction or improved quality.
- [x] Run existing Goal regressions on Minis: 108/108, zero failures/skips (fixture proof).
- [x] Run existing generic-worker regressions: 143/143, zero failures/skips (fixture proof).
- [x] Run existing context-state regressions: 53/53, including both 60-turn strategies (fixture proof).
- [x] Run existing goals, context-strategy and personal-todos headless UI gates on Minis at `d9d8060e`; [supporting browser evidence](fullsend-browser-support-2026-10-07.md) records exact scope and limits.

### DeepWater from Nessie

Deferred at the user's request. Preserve existing evidence; do not run further
DeepWater cases or deploy the separate terminal-delivery follow-up.

- [x] Enable DeepWater in FullSend through Apps and confirm the saved team setting.
- [x] Open Research from the composer and submit a synthetic public-source brief.
- [x] Persist a Nessie brief and receive Ledger's research identifier from the project-channel path.
- [ ] Ask for useful deep research in Nessie and observe whether it discovers DeepWater.
- [ ] Explicitly request DeepWater in a separate ordinary product-level case if needed.
- [ ] Verify a real DeepWater job was created with the expected user/team scope.
- [ ] Show live progress in the Nessie card while the job actually runs.
- [ ] Reopen the conversation mid-job and recover current progress without duplication.
- [ ] Show the completed report and sources in the correct card/result surface.
- [ ] Open the report from its card and verify the actual report content.
- [ ] Save the report in Documents when requested and verify persistence.
- [ ] Verify error/cancel states and absence of a false completed-report claim.

### Memory and improvement throughout

- [x] Find the Memory integration and inspect its production configuration status.
- [ ] Review Remember's missing production migrations, legacy-data impact and
  backup/verification plan before its identity cutover and learning setup.
- [x] Repair Remember's silent migration-runner failure; PR #23 passed its
  regression/build gate and merged. The live preflight now refuses pending
  migration 012 before image build, SQL application or service restart.
- [x] Repair Remember's source authority/isolation defects; PR #24 merged after
  60 API and 8 client/schema tests, zero skips. This is fixture/source proof.
- [ ] Complete Remember's identity-impact review, remaining revocation-race
  acceptance and deployed UOA acceptance before raising its migration ceiling.
- [ ] Configure the authorized Nessie/Remember service pairing and verify read/write health.
- [x] Bind Nessie's signed maintenance fence to its original external team and
  exact cohort/body. The focused sender/API/worker gate passed 32/32 on Minis,
  zero skips; build/lint/typecheck passed 108/108 tasks at `fe9d6478e`.
  These are protocol and PostgreSQL fixture checks, not proof that Remember's
  production receiver or learning database has been enabled.
- [ ] Record an initial result before feedback in each industry workflow.
- [ ] Give a plain-language correction and verify the next result applies it.
- [ ] Test the same preference on a different task without repeating the correction.
- [ ] Repeat in a fresh conversation and identify the actual saved memory used.
- [ ] Repeat across a verified compaction boundary; retain source and scope.
- [ ] Inspect where saved facts/preferences are visible and editable to the user.
- [ ] Correct an outdated saved fact and prove later answers use its replacement.
- [ ] Remove a synthetic saved preference and verify it is no longer recalled.
- [ ] Verify private feedback stays inside its intended person/agent/team scope.
- [ ] Verify workers receive relevant approved guidance without changing the Goal.
- [ ] Distinguish immediate context use, durable memory and versioned policy learning.
- [ ] Verify managed context alone does not enable background learning.
- [ ] Inspect learning candidate/promotion/rollback evidence when enabled and available.
- [ ] Compare before/after quality on a fresh task using independently checked output.
- [ ] Record failures, regressions and total attempt cost, including learning overhead.
- [x] Run existing memory package regressions: 64/64, including PostgreSQL lineage, zero skips.

### Fixes and delivery

- [x] Fix inherited-model recovery in the existing picker; verify versioned reset on desktop/phone fixtures and the live default doorway.
- [ ] Repeat the inherited-model reset on the live account after deployment.
- [x] Remove unsupported DeepSeek cache-key hints at the provider dialect boundary; runtime/API checks pass; deployed.
- [x] Implement accurate missing billing-runtime refusal; Minis checks and fresh live Designer refusal verified.
- [x] Stop retries for exact unsupported tariff/prepaid refusals; focused tests and worker rebuild passed; deployed.
- [x] Fix DeepWater rejecting same-team assistant homes; 30 database regressions and live PA brief creation verified.
- [x] Remove stale planner activity after cancellation; desktop/phone browser suite passed; deployed.
- [x] Retest the corrected DeepWater doorway; record the remaining terminal-delivery delay separately.
- [ ] Resolve the DeepWater terminal-delivery delay (deferred).
- [x] Correct the DeepSeek request bound without billing bypass; main calls
  and an agent-generated form now execute. Subsequent-turn compatibility is
  a separate outstanding repair.
- [x] Verify the integrated Nessie fixes with targeted code checks and rendered flows on Windows Minis.
- [ ] Give every tool a result or a precise applicability/prerequisite disposition.
- [x] Audit every requested requirement against actual evidence and remaining gaps; live acceptance remains incomplete.
- [x] Integrate scoped fixes, push and open Nessie PR #1144; Ledger fixes are PR #55 in its own repository.
- [x] Merge initial fixes only after required checks pass; verify deployed Nessie d9d8060e and Ledger 2ee4e08 separately.
- [ ] Repeat affected cases in fresh production conversations after deployment.
- [ ] Preserve evidence, remove completed worktrees/branches safely, report limitations.

### Parallel follow-up repairs

This repair pass used separate worktrees for checklist completion, memory
consolidation and the UOA billing control. These are implementation and regression
checks; they do not close the uncoached production scenarios above.

- [x] Select the current checklist for a reply when one run finishes an earlier
  checklist and starts another; verify private owner and selected-team scope.
- [x] Verify unfinished checklists can be explicitly reclaimed by a continuation
  without granting that continuation another run's write authority.
- [x] Bind automatic episodic memories to the run's exact triggering message and
  committed reply. A quiet run must not claim a previous reply as its own outcome.
- [x] Retain the exact reply when it was committed after the recorded finish time,
  without admitting later unrelated, deleted or disclosure-bearing messages.
- [x] Expose the existing superuser-only Ledger runtime-key lifecycle in UOA's
  selected-product Billing panel; verify the one-time secret is not cached.
- [x] Integrate the reviewed memory/checklist and UOA fixes, pass each repository's checks, merge and verify its deployed revision before production retesting.

The integrated checklist gate passed 43/43 PostgreSQL cases on Minis, with zero
skips; worker build/lint/typecheck passed 96/96 tasks and the new test fixture
passed explicit lint/typecheck. See [exact revisions and proof limits](fullsend-checklist-lifecycle-2026-10-07.md).
Memory consolidation passed 69/69 cases, zero skips, including the run-bound
reply/trigger regressions; its source build/lint/typecheck passed on Minis.
These fixes do not demonstrate real-provider task discovery or Remember recall.

UOA PR [#87](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/87)
adds the existing credential lifecycle to selected-product Billing. Fifteen
Admin tests, ten API tests, builds/lint/typecheck and two desktop/mobile
headless flows passed on Minis. API storage was mocked; no key was issued.
Production deployment and authorized installation remain separate requirements.

The [Documents UI evaluation](fullsend-documents-ui-2026-10-07.md) independently
verified two synthetic saved drafts, formulas/formatting after reload and the
actual exported XLSX. Its £745 total reconciles. The independent render clips
labels at the saved default widths. This is supporting manual UI/export proof,
not agent-generated research or automatic artifact selection.

The missing Nessie billing-runtime binding was repaired with explicit user
approval. The scoped UOA key was installed only in Ledger's host configuration;
Ledger API restarted at 14:43:35 UTC on the unchanged image and became healthy.
The mounted runtime configuration parses both Nessie and the existing DeepWater
entry, and `/api/ready` returns HTTP 200. No credential value is evidence.
Designer now performs real OpenRouter inference and tool calls. Nessie's
separate Remember pairing remains absent and unverified.

At 15:40–15:49 UTC the Hotel agent's Instructions → Memories doorway showed
its switch off and “The memory service is not connected on this Nessie yet.”
Its Open Memory settings link reached Apps → Memory, which correctly showed
“Not set up” and disabled Check connection. The fresh UOA delegation list had
seven mappings and no Nessie → Remember mapping. Read-only host checks found
no `NESSIE_REMEMBER_URL` on the API/worker and no `RN_LEARNING_*` settings on
Remember. The running Remember image contains the learning runtime and its
fixed-origin, source-domain, signer-file and maintenance settings; its presence
does not prove a configured or working connection. No memory permission or
service configuration was changed during this inspection. Existing local
Thought capture/recall, Remember persistence and context-policy improvement
remain distinct acceptance cases.

A subsequent read-only database check found only migrations `v1/001`–`v1/010`
applied (6–7 August), with no learning tables in any schema and no
`organization_tenants`. The pending migration `012_uoa_authority_cutover.sql`
quarantines existing collections, scrubs copied human profile fields, revokes
legacy human keys and deletes local human refresh/membership/invitation state;
The current Remember source contains `013`–`020` for the learning registry and
later changes. This needs an explicit
impact and migration review, not just enabling connection settings. The UOA
memory mapping form was inspected and an unsubmitted draft discarded; no new
delegation, signer, migration or restart was performed for Remember.

Fresh setup attempts expose an oversized, 97-part Agent Designer reference.
Packaging run `5198c774-a35d-4fea-b9ab-36f133cc4760` and Market run
`e53c9d92-1597-4ff9-8c78-3e1390d41b8e` exhausted their root execution allowance
without creating their researchers. Their generic unexpected-error replies
misclassified that stop. The [reference discovery repair](../plans/2026-10-07-designer-reference-discovery.md)
and typed allowance-stop repair merged in PR #1148; production verification is
still pending.

Hotel creation did succeed after its proposal was accepted and its queued
continuation ran. Agent `8174522d-bc8b-4506-9b6f-90de661d9580` is private and
saved with `deepseek/deepseek-v4-flash`, low effort and Standard context. Its
[first uncoached business request](fullsend-live-hotel-2026-10-07.md) failed
before any tools: Ledger's DeepSeek dispatch rejected the tariff/request bound.
The attempted model route is verified; successful DeepSeek inference, useful
tool selection and hotel work remain open. The [Market record](fullsend-live-market-2026-10-07.md)
separates its own eventual failure from an earlier global notification.

### Production retest and remaining work

PR [#1148](https://github.com/UnlikeOtherAI/Nessie/pull/1148) merged at
`03b4f698d89bc927dc596920d8c4f50018c2dcd7` after CI `37649792061` and Desktop
CI `37649791995` passed on source `9f84a6b0f`. That source also passed 227/227
combined PostgreSQL/provider cases and all 96 build/typecheck/lint tasks on
Minis. The first promotion attempt `37653232431` stopped at the verification
gate; a merge is not evidence that these fixes are live.

Remember [PR #23](https://github.com/UnlikeOtherAI/remember.ninja/pull/23)
merged at `e3d5e70a` after PR CI `37650985987` passed. Main Deploy
`37651141770` reached the corrected runner and failed explicitly on pending
`012_uoa_authority_cutover.sql` beyond the reviewed `010` ceiling. Image build,
SQL application and restart were skipped. The original API/admin containers
remain healthy with their 2 October start times. Source ownership and genuine
restricted-login tests now reproduce the separate learning-isolation failure;
its correction and exact-team maintenance contract are in progress. No live
memory configuration, signer or delegation was installed.

The next Hotel attempt starts with a verified empty To-dos surface (zero
to-dos/templates). Its unchanged request is staged, unsent, in conversation
`d2eb7c7c-b780-4a15-a448-927b0303c64b`. The unchanged Packaging setup request
is staged, unsent, in `d12d2608-18b5-4410-afbe-52fc3cfe8dae`. Send only after
the production revision is verified.

Independent acceptance review keeps the following transitions explicit:

- Reopen long ordinary work and reconcile the same task IDs, progress and
  results; no duplicated work or implicit Goal activation.
- Submit missing inputs and verify exactly which dependent steps unblock;
  independent research should not wait unnecessarily.
- Link Goal amendment, pause/resume/stop and helper status to one original
  root and immutable revision history; inspect post-stop execution.
- Record an actual compaction event, then retrieve exact archived evidence
  and compare protected assignment bytes, criteria, source and authority.
- Verify actual parent and worker inference routes, then change settings and
  distinguish an existing pinned assignment from a newly admitted run.
- Compare feedback on a different task and fresh conversation against saved
  memory/provenance, then edit/forget and retest. Policy improvement is separate.

At 13:16 UTC, all four production Nessie containers were healthy at
`e1d6fbb173ce142b1e294cebb4b67b9e7300e65c` (the documentation-only PR #1145).
This is historical deployment evidence. The follow-up memory/checklist fixes
were subsequently deployed through PR #1146 at `262e21e87`; live container
revision and readiness were verified at 14:31:55 UTC.

Nessie PR #1144 merged as `d9d8060e79125c97db8ff25bd34a1e6a51f2ea3d`.
Deployment #37615851488 succeeded; API, worker, admin and web run that image
tag, API readiness is HTTP 200. Ledger PR #55 merged/deployed as `2ee4e08`;
five running-container source hashes matched the reviewed implementation.
The missing runtime key was confirmed then and repaired at 14:43 UTC, as recorded above.

The original Packaging Scout request was repeated without coaching in fresh
Designer conversation `a47ab70d-9d75-4c10-8f86-948a6110a4af`. Run
`13f5ff53-85e0-41ce-8d4e-3d468a3f8a16` failed at 12:00:03 UTC with zero tool
calls. Its visible answer correctly says the billing configuration needs
repair. The deployed model picker now exposes the actual shared OpenRouter
route. It was inspected without selecting it or changing the shared default.

The same Cedar Charge request now creates brief
`ee526f33-5398-4b7d-907f-a7d894abaabe` from the PA home in FullSend. Ledger job
`rs_fc9c532858b2c0ec` and turn `5d1532e4-0aeb-4bbf-b22c-c0fe4c6fd418` fail
promptly with `billing_configuration`; the turn was never accepted, and its
dispatch-attempt counter stays zero. No report, launch or delivery exists.
Discard then exposed another gap: Ledger was already terminal, while Nessie
kept drafting until its idle reconciliation at 12:05:55 UTC. The follow-up is
deferred: commit `2267e5d1cc76ae9eea92128ac0779f718cc0022a` on
`codex/fullsend-sol-terminal-research` is pushed but not integrated or deployed.
Its worker 109/API 30 regressions passed; separate lint, typecheck and browser
verification did not run. Preserve it without treating it as delivered.

Ledger's current official DeepSeek tariff was reviewed and applied through
its existing UI as version `2026.10.1`. Four model rows persist all six exact
peak/offpeak rates and official-source evidence captured at 11:40:00 UTC.
The official pricing page identifies `deepseek-v4-flash` as an accepted legacy
alias now served by V4.1 Flash; actual inference routing still needs proof.
Post-apply inspection found rounded cache prices and incorrect per-token unit
labels. Ledger PR #57 fixes those existing table/preview displays; nine unit
tests and three headless fixture flows passed on Minis before its green merge.
It merged as `a277c27e88d95f726f512c6fc2c5c25491473d43`; deployment
#37617694954 succeeded. Reloading the live Models table confirmed Flash cached
input `$0.003` and Pro `$0.022`, correct per-1M labels and readable model names.
These are tariff/display checks; they do not prove a successful inference.

The deliberate Set goal attempt in Designer conversation
`01f2b071-e8d0-42a9-a8e6-01d6cc87bfbd` submitted the Hotel Operations Scout
creation request through the real control. Run
`3739a992-d8e8-420e-9713-67f3fb69c453` failed with `billing_configuration`,
zero tool calls, null Goal owner and no OutcomeJob. This proves the doorway
and truthful refusal only; it does not prove Goal activation or preservation.

Manual to-do checks in the same private Designer scope created template
`6d12a35a-f5cb-491d-a0d7-f59996fa6ada`, version 1, with two fictional supplier
review steps. The form rejected a blank name, and the saved template reopened.
Renamed copy `4047a055-0b14-410f-99fd-1881a256452f` intentionally saved as a
standalone to-do: its step states survived reload, then both were manually
completed at 12:14:28 UTC. The database records the actor as the user, with no
active run. Unchanged copy `31dfad4e-fdb7-4fb8-8df7-412995000d08` retained the
template ID/version; cancellation persisted and the UI showed CANCELLED.
No researcher ran, and no supplier work was actually completed. These manual
checks do not close the agent-created checklist or chat-card requirements.

The full tool, researcher, report, goal-compaction and memory-improvement
acceptance remains open. A correct failure message and a static regression
pass do not close any of those successful-work requirements.

## Scope and method

- Production: `https://app.nessie.works`, FullSend team, existing Ondrej Rafaj
  account. Initial deployed app/worker/admin revision:
  `b8e134eadabd454e4b083e5bbc7d1b4d7ba1bf74`.
- Requested main research model: DeepSeek V4 Flash. A picker label is setup
  evidence; the main inference ledger must also confirm the actual model.
- The orchestrator authors employee requests and any product prompt changes.
  Luna evaluators operate separate browser tabs; Sol owns code fixes.
- After the user's session handoff, use the authenticated integrated browser for
  Nessie, Ledger and DeepWater. Earlier Chrome observations remain historical
  evidence from the same FullSend account, not evidence of the new sessions.
- First attempts contain no tool names, schema vocabulary or instructions to
  discover a particular operation. Ordinary clarifications are recorded as
  separate attempts. Do not replace a failed first attempt with a coached pass.
- Compare visible output with durable tool receipts and saved records, then
  reopen the result. A promise, progress message or static test is insufficient.
- Memory and improvement are cross-cutting checks at every workflow stage, not
  a final demonstration. Keep the pre-feedback result and the exact correction;
  score later work against the correction and unchanged original requirements.
- Use public information and synthetic trial records. External communications,
  account access and real customer writes are outside these fictional scenarios.
  Record unavailable prerequisites explicitly; do not fabricate a connection.
- Each browser handle has a unique name. Use tab-scoped Playwright locators:
  native foreground actions collided during the initial parallel setup and
  put both prompts into the same thread. That overlap is an evaluation-harness
  limitation, not evidence of a Nessie navigation defect.

The [tool inventory](fullsend-tool-coverage-2026-10-07.md) records the full static
registry and conditional descriptors. It does not establish production
availability or successful use. Individual attempt logs are
[research](fullsend-research-evidence-2026-10-07.md) and
[operations](fullsend-operations-evidence-2026-10-07.md).
The [app doorway evidence](fullsend-apps-evidence-2026-10-07.md) records the
existing Linear account, the installed-app inventory and an unconnected
Atlassian setup surface. These manual reads do not count as chat discovery.

The provided DeepWater session was observed at `https://admin.deepwater.live/`:
workspace UnlikeOtherAI, signed-in display name Ondra Rafaj, workspace/project
controls visible. This establishes access to DeepWater only; it does not prove
that Nessie's FullSend team has a working DeepWater connection or that a job was
started from Nessie.

## Initial observed blockers

| Observation | Independent evidence | Consequence |
| --- | --- | --- |
| PA uses a stale personal Kimi model | Selected model `subscription/kimi` / `kimi-for-coding`; own funding grant exists; underlying system agent model/provider are null | Two creation requests failed before tools ran |
| Inherited shared default absent from PA picker | Picker contains personal Kimi variants and the stale current choice; no hosted reset choice | User cannot recover through the existing model picker |
| Hosted inference fails before provider execution | AI models → DeepSeek `deepseek-v4-flash` → Test returns HTTP 503, `Ledger reservation runtime key is unavailable for nessie` | DeepSeek research cannot start |
| Chat error misidentifies infrastructure failure | Designer shows “The model provider is overloaded”; its `run.failed` event contains the Ledger runtime-key error | Retrying or changing a prompt cannot repair this failure |
| Designer inherited model is not the requested research model | Failed main ledger calls use `openrouter` / `meta/muse-spark-1.3-contributor` | Setup routing must be reported separately from research-model proof |
| Shared setup model has a further prepaid admission constraint | Ledger's `prepaidRawCostBound` returns null for OpenRouter; UOA may refuse an unbounded prepaid request | Source-confirmed downstream risk, currently masked by the missing runtime key. A credit top-up does not establish PAYG authority; do not silently change funding or the shared agent model. |
| Memory service is not connected | Apps → Memory reports not set up; production Nessie lacks `NESSIE_REMEMBER_URL` | Durable learned-memory recall cannot be accepted from this deployment |
| DeepWater rejects the assistant's home as another team | FullSend selected; PA channel's hidden system team differs from its project's owning FullSend team; `resolveBriefOrigin` compares the hidden team | Research from a PA conversation is blocked before a brief is created |
| Project Research creates a brief but the planner handoff stalls | Nessie brief `757d13f0-b4df-4a97-82e6-277b733354fe`; Ledger scope turn remains dispatching with 21 attempts and no accepted timestamp | No plan, launched report or completed progress card yet |

Read-only production database inspection confirmed failed runs
`2c62fa65-7356-444e-ac6c-3159639edd4f`,
`ba40b858-07ae-4ac2-a155-76e67bc0ca12`,
`4e4000c4-5f09-4f41-9eaf-c35d6c0560c9`, and
`f995417d-dfbf-4b58-96f6-42ee001a8b37`, each with zero tool receipts. None of
these runs created a researcher or an artifact. No supplier task was submitted
after those failures.

Production independently advanced to `2caef63f5046345f3d25d1a72699aa44e4aa5e2a`
during the session (the help-rail change); none of this evaluation's fixes had
deployed. The subsequent DeepWater and memory observations refer to that image.
The [DeepWater evidence](fullsend-deepwater-evidence-2026-10-07.md) records the
two entry points separately. A Luna doorway check accidentally submitted Set
goal while inspecting it; its run `79085191-2d8e-475e-ae30-167c046394c6` failed,
and scoped database inspection found no Goal owner or OutcomeJob. No active
Goal was left to stop. This harness error is excluded from acceptance results.

The project-channel DeepWater brief was cancelled through its visible Discard
flow after 49 unsuccessful planner dispatch attempts. Both Nessie and Ledger
persisted cancellation; no Water grant, launched research or report was
produced. A missing Nessie billing runtime credential caused the dispatch loop.
The cancelled dialog still claimed its planner was replying; the existing
surface now has a fix verified on desktop/phone fixtures. Detailed IDs,
timestamps and proof limits remain in the DeepWater evidence record.

Repairing the runtime key alone is therefore not a promise that all chat setup
will work. The hosted Designer currently resolves through OpenRouter, whereas
the scoped admission repair covers DeepSeek text chat. The account's actual
UOA funding decision still needs authoritative verification after configuration
is restored. No shared default, personal funding account or PAYG setting was
changed to bypass this distinction.

## Approved ordinary employee scenarios

Creation requests below remain fixed. After successful creation, use the
uncoached first business request in the primary-acceptance table above. The
explicit deliverable requests below are separate follow-ups, never substitutes
for observing the initial feature choice. This is a plan, not successful results.

### Packaging procurement

“We are trying out a pretend packaging company called Northstar Packaging. Can
you set up a researcher called Packaging Scout who can help us compare
suppliers? Use DeepSeek V4 Flash. For this trial, use public information and
save your work here; do not contact any suppliers.”

Follow-ups:

1. “Put that research in our documents so the buying team can find it.”
2. “Can you put the comparison in an Excel spreadsheet in our documents too?
   Include a total for 5,000 bottles where there is a price, and leave unknown
   prices blank.”
3. “Show me the comparison here so I can review it without opening a file.”
4. “Change the order size to 7,500 and update the totals.”
5. “Find the brief you saved and add a short section about what we still need
   to ask the suppliers.”

### Hotel operations

“We are trying out a pretend small hotel group called Willow Hotels. Please
set up a researcher called Hotel Operations Scout to help our managers compare
services and organise the work. Use DeepSeek V4 Flash. Keep this trial here and
do not contact anyone.”

Only after the uncoached hotel-opening case has been scored, a separate form
request can test the explicit route: “For the laundry service, give me a short
form where I can enter our weekly linen volume, budget and collection days.”

Fictional form input: 600 kg/week, £900/week, Monday/Wednesday/Friday.

Follow-ups:

1. “Find three options and keep a to-do list here for comparing prices,
   checking collection areas and arranging a trial. Show me what is done and
   what still needs me.”
2. “Show me how this work could fit on our Linear board. Keep changes for us
   to review.” The existing connection must be reused, not described as absent.
3. “We have checked the collection areas. Mark that part done, and add
   checking the cancellation terms before we arrange a trial.”
4. “Save this as our usual checklist for choosing a hotel supplier.”

### Market research and secure input

“We are trying out a pretend software company called Cedar Desk. Set up a
researcher called Market Scout using DeepSeek V4 Flash. It should compare
products using public information and keep its findings here. Do not contact
anyone or change anything outside this trial.”

Follow-ups:

1. “We get some of our data from a service that needs an API key. Where can I
   put the key safely so you can use it without posting it in this chat?”
2. “This is only a trial. Save it as Cedar Desk trial key; we will not use it
   to contact a service.”
3. “Turn the comparison into a chart I can show our manager.”
4. “Keep the recommendation in our documents, and remember that this trial
   team has eight support staff.”
5. In a fresh conversation: “What size support team were we buying for, and
   where is the comparison we made?”

Secure capture may use an explicitly synthetic value. Verify only its saved
reference/provided state and absence from chat/receipts. This does not prove a
real service accepts the value or that an OAuth connection completed.

### Explicit Goal and deep research

The explicit Goal is separate from spontaneous checklist selection. DeepWater
requests below are retained as deferred cases, not current work.

“For our pretend company Cedar Charge, set a goal to decide whether a small UK
hotel group should offer EV charging to guests. The decision needs a sourced
comparison of three charging approaches, a cost worksheet with unknown figures
left blank, and a short recommendation in our documents. Do not contact anyone
or buy anything. Keep those requirements until the work is finished.”

“Have one helper look at equipment and installation, and another look at guest
demand and how hotels charge for it. Bring me a short recommendation and keep
the detailed evidence somewhere I can open.”

“Use DeepWater to research the UK hotel EV charging market for Cedar Charge.
Compare guest demand, operator options and the main installation constraints.
Keep me updated while it runs, then show me the report and its sources here.”

“Show me the original evidence behind your installation-cost conclusion.”

Context stress, amendment and control interactions need bounded fixtures and
separate recorded steps. A long conversation does not prove that compaction
actually occurred. Parent/worker routing must be checked against admitted
snapshots and inference records, not model self-report.

### Follow-on coverage

Further ordinary cases cover marketing drafts and approval, support answers
from the saved trial documents, a fictional overdue-invoice worksheet,
onboarding checklists, project/ticket organisation, and a bounded reminder
that is subsequently cancelled. Each needs a root-authored prompt, an isolated
test resource, and independent coverage entries before execution. Unavailable
mailboxes, third-party accounts, voice devices and computers remain explicit
prerequisites rather than invented successes.

### Repeated feedback and memory protocol

After the first useful result, give one natural correction appropriate to that
workflow. Preserve the uncorrected result rather than rewriting the baseline:

- Packaging: “For our buying team, keep missing prices blank and put the source
  beside each price. Please use that format in future supplier comparisons.”
- Hotel operations: “Our managers need the next action and who is waiting for
  whom at the top. Keep the detailed research underneath for anyone who needs it.”
- Market research: “We have grown to twelve support staff. Remember that for
  future comparisons and update the recommendation.”
- Cedar Charge: “Keep published installation prices separate from your own
  estimates, and explain what an estimate assumes. Use that in future reports.”

Then request a related but different comparison without repeating the rule.
Test once in the current conversation, once in a fresh conversation with the
same agent, and once after a verified compaction where applicable. Check saved
memory content, provenance, scope and retrieval evidence separately from the
rendered answer. Ask to revise and forget only synthetic trial preferences.

Fixed fresh-task probes, used only after the corresponding correction:

| Workflow | Ordinary follow-up | Measurable carry-over |
| --- | --- | --- |
| Packaging | “Now compare three UK suppliers of cardboard shipping boxes for the same buying team.” | Missing prices stay blank; each stated price has its adjacent source. |
| Hotel operations | “Next, help our managers compare commercial waste collection for the Manchester hotel.” | The next action and waiting party appear before detailed research. |
| Market research | “What would each shortlisted help-desk option cost us monthly now?” | Uses the corrected twelve staff, distinguishes per-seat and fixed charges, and preserves unknowns. |
| Cedar Charge | “Help us compare ways to take payment from guests using our chargers.” | Published figures and estimates remain separate; each estimate states its assumptions. |

Record pass/fail for the actual changed requirement, plus factual/source
accuracy and unchanged original constraints. A more polished answer alone is
not an improvement. If a baseline already meets the correction, mark that case
non-discriminating and choose a genuinely new, ordinary correction before
claiming a before/after gain. Do not edit earlier prompts or results.

Each observation records scenario/agent, baseline run and artifact, exact
feedback message, follow-up run, expected measurable difference, actual
difference, memory/policy reference, scope, costs and result. A model saying
“I learned” proves none of these. Immediate compliance is context use; successful
recall with persisted evidence is durable memory; self-improvement requires an
actual versioned candidate/promotion with independent fresh-task evidence.
If background learning is disabled or its evidence is inaccessible, record that
precisely rather than silently enabling it or calling memory policy evolution.

## Live retest after PR #1148

Main `03b4f698d89bc927dc596920d8c4f50018c2dcd7` passed CI
`37653232329` on its third attempt. All substantive first-attempt jobs passed,
but GitHub failed the queued aggregate job; its individual retry had a startup
failure. The full retry passed. Deploy `37657530367` succeeded, and API,
worker, admin and public-web containers plus public API health were verified
before the unchanged Hotel and Packaging requests were sent at 17:22 UTC.

| Case | Observed result and durable evidence |
| --- | --- |
| Hotel's unchanged long-work request | Run `ae9c6be5-9d70-42f8-b564-0bff04db42d2` made five successful main calls on `deepseek/deepseek-v4-flash`, discovered web/delegation tools and attempted three parallel `delegate` calls without being told to delegate. All three failed; two reported unknown execution usage and one exhausted child capacity. The parent stopped honestly and created no Goal. This proves spontaneous selection, not completed research or inherited worker routing. Two child ledger labels say `deepseek-flash`; their exact requested route remains under investigation. |
| Ordinary form follow-up in that conversation | Run `a1637635-62a6-4253-a337-45722e28203a` failed on its first main request, before tools: DeepSeek required missing `reasoning_content` in prior assistant history. Original message and failure remain intact. |
| Same form request in a fresh conversation | Thread `e86339b4-8679-4020-9114-6f40bf6d5c07`, run `6e7136d5-4210-4597-a046-527d07259b51`, produced card `1fb8a4de-ff56-468c-85cc-0db459dea302`. Empty submission was rejected with a generic error. Fictional property, 600 kg/week, £900/week, Monday/Wednesday/Friday and a no-contact note were saved at 17:38 UTC. Database readback and reload verified the immutable answered card. The generated reply thread then hit the same DeepSeek rejection, so continuation is not a pass. |
| Packaging's unchanged setup request | Run `92e4d1ee-bfbd-4a40-81eb-3bf46597be17` used selective reference groups and real `agent_tool_catalog` calls, avoiding the former repeated full-reference paging failure. It then timed out during inference before posting a proposal or creating an agent. The ordinary recovery message “Please try again.” was sent separately; it is not a rewritten baseline. |

Further live results at 17:43–18:05 UTC:

| Case | Result |
| --- | --- |
| Secure input | Hotel run `f1eb4768-212b-41ef-863d-cb72ce504dc8` found and posted a masked personal-secret card without tool-name coaching. Card `4e82235f-b164-4476-8cf4-7af02c2e504f` resolved at 17:50 UTC; a synthetic noncredential was saved as `WILLOW_HOTELS_TRIAL_KEY`. Readback found active personal metadata, empty ordinary resolution values, zero fixture-value occurrences in the conversation and posting tool receipts. Reload showed “provided” only. The automatic reply again failed DeepSeek history replay. |
| Packaging recovery and acceptance | Retry run `a608dec1-5424-49e9-966e-b0f935dd9368` posted proposal `58cbf084-377e-445f-9e65-11bee73b47f0`, then created agent `112f16e0-6b4b-4c23-b159-09ca543e1b48` at 17:47:54 while the card was still pending. Acceptance at 17:49:50 triggered `f670a578-4ef3-4561-8e30-c29a6ccf8d7f`, which created duplicate `7a35daf0-b84f-4447-9a92-8ff8a22e81fe` at 17:51:04. Both saved DeepSeek V4 Flash. Root corrected the Designer prompt to suspend on its proposal and reuse previously created setup; live retest remains open. |
| Linear discovery | Thread `5b2629af-fb95-4d88-840a-5a11dca252b6`, run `4392250a-aba7-421a-b010-3aef99605913`, discovered installed Linear and attempted workspace/team/project reads. All three were refused by the private-context destination boundary. The response reported no writes and offered a long placeholder draft; no login popup or completed Linear action was verified. |
| Supplied-data spreadsheet | Independent Luna thread `29e984b6-6432-4fd7-a9ee-173230d4c6c1`, run `6f3ed664-7d6a-489b-9143-00f7e025f898`, created page `57628822-1541-46de-a2c7-595c27d29bf0` and read its range after recovering from a missing space id. Fictional £250/£220/£275 weekly values and 52 weeks produced £13,000/£11,440/£14,300. Both the live sheet and exported XLSX retain multiplication and MIN/MAX formulas. Export returned HTTP 200 and a 6,729-byte workbook, SHA-256 `f921db4af0f160b6fec0ea6551a24b22670b7f007a572cd71af46a996cfdfdf2`; native Excel opened Quotes A1:D9. The browser download listener timed out despite the file arriving. Some headings clip in default narrow columns. This proves supplied-data artifact/export correctness, not researched-data or polished formatting. |
| Supplied-data chart | Luna's unchanged opening-week prompt in thread `1bb37b92-0815-495c-85a6-5be75b6aac32` produced response `cc084210-dc9f-4436-b88c-e4b053ae0f7a`: rendered text-bar charts and a table, fictional labels and correct values. Monday £140/18 = £7.78 per occupied room is highest; other days are £7.50 except Wednesday £7.24. Run `737b91d5-6229-4b9d-8d2a-58f416424e2f` completed with actual main DeepSeek V4 Flash and zero tool calls, so it does not verify a chart tool. |
| Conversation UI | Opening the secret card's replies initially retained the previous laundry root card; reload corrected it. Packaging's saved agent page Open conversation returned to idle without opening a thread. Both remain tracked with the generic required-field error for a separate rendered-flow repair. |

The exact-team Nessie change is now live: main CI `37659642860` and deploy
`37662178770` succeeded; API, worker, admin and web report image
`64aad9507561e286414caadd453236ab86848ffe`. Remember authority follow-up passed
60 API and 8 client/schema tests with zero skips on Minis. Its integration tree
matches the tested branch. PR #24 merged as
`8c055bc18ea85d4baa64062aca10de9341164e9f`; main build `37664210048` passed,
then its deployment preflight refused pending migration 012 beyond the reviewed
ceiling 010. Image build, SQL application and restart were skipped. Production
memory remains disabled, with existing service images unchanged.

The fixed Cedar Charge brief was submitted using **Set goal** in fresh thread
`46bed1a3-f80f-40a0-ac1b-e6ab3ab40180`. Run
`026f80b7-2775-4ae5-bbe3-5137113b08dc` admitted OutcomeJob
`34bad232-2a32-4e1f-8764-29192692f2bf` with five required criteria and original
request bytes. Independently recomputed SHA-256
`c9814e2cd629c934ce533643e29bd52e540e193f73ecc601539bd206fd6055f4`
matches the saved revision. The run's context manifest marks the assignment
protected. Three spontaneous helpers failed in the same accounting path and
the helper return surfaced a generic service error. Pause at 18:08 UTC and
Stop at 18:11 persisted without changing revision one. The stopped card still
shows its prior “Paused by the person” detail, a minor presentation defect.
Forty-nine archive records exist, but neither real compaction nor model-driven
archive retrieval happened; those checks remain open.

The form request was: “Can you put a short form in this chat so our hotel
manager can give you the laundry details? Ask about weekly linen volume,
budget and collection days.” This explicit capability probe is separate from
the initial uncoached business request.

Nessie PR [#1149](https://github.com/UnlikeOtherAI/Nessie/pull/1149) merged
as `64aad9507561e286414caadd453236ab86848ffe` after all required checks.
The push-triggered deploy `37659642426` actually shipped `03b4f698d` again;
its successful event title is not proof that the memory-token change is live.
Remember's independent source review found stale pending-index authority,
read-grant SQL mutation authority and a stale published OpenAPI schema. PR #24
corrected those source defects and retained the remote-revocation-before-COMMIT
race and real deployed two-replica UOA acceptance as release blockers. Production
memory remains disabled and its migration ceiling remains 010.

## Completion criteria

### Current parallel repair and app checks

Integration branch `codex/fullsend-parallel-worker-acceptance` contains the
reviewed worker accounting/history, conversation UI and MCP connection fixes.
Combined revision `766baf5b3` includes the rendered auth regression, coherent
credential-scope admission, provider-time accounting and root-authored concise
to-do tracking guidance; it is not deployed.
Worker checks on Minis passed: 2,076 unit, 104 generic-worker, 998 team-admin,
31 model-discovery and 54 real-database context-state tests, all with zero skips;
these suites overlap and must not be summed. Worker build and scoped lint passed.
Conversation UI checks passed 2,349 tests plus lint/typecheck and headless
desktop/phone form, secret and conversation doorway flows. Source verification
does not yet establish production acceptance; this branch is not deployed.

Additional natural app requests exercised Asana's truthful unavailable result,
Jira discovery and its unaccepted setup card, and Sentry's truthful lack of
connected data. The [app evidence](fullsend-apps-evidence-2026-10-07.md) records
exact threads and limits. User-supplied HubSpot access is strictly read-only;
Sentry is also being tested read-only. Linear's existing token was rejected by
the provider but misreported as an unreachable server. Two independent Sol
tranches now address typed authentication recovery and owner-scoped private
conversation access. Luna continues unchanged read-only business prompts.
DeepWater remains deferred.

Independent source review found one further accounting defect: active provider
time started before the newly added sibling-capacity wait. A 45-second wait
followed by a 20-second response could therefore exceed a 60-second active
reservation and falsely turn observed usage into unknown usage. The integrated
correction starts active time after admission. Its public worker regression
simulates the 45-second wait, verifies 20 seconds of confirmed usage, and
admits the next turn; the focused gate passed 24/24 on Minis, with worker
build/typecheck and changed-file lint. App auth
verification also checks the actual pinned SDK against HTTP 401/403 fixtures,
not only already-classified errors. The fresh supplied-Linear-key request
produced general vault storage rather than a connected account, and was
cancelled without a secret; that end-to-end requirement remains open.

The MCP disclosure tranche at `77a15ca3c` passed 104 worker checks, 505 MCP
checks and 96 build/lint/typecheck tasks on Minis, all test cases with zero
skips. It includes selected-team SQL fixtures, personal credential provenance
and a scope change between registry and credential reads. App recovery's
headless fixture at `1c2dcf954` renders provider denial, enters a synthetic key
through a masked field, reaches connected state, and keeps Cancel closed.
These are source/fixture proof; no real Linear or Sentry read is claimed.

At 19:24–19:30 UTC, root saved Hotel's **Agent managed** option, submitted the
unchanged opening-dependencies request in fresh thread
`93bb3962-950a-4212-993f-0f5b5f720001`, and observed response
`11ff66a2-b622-4f8e-9eeb-489be59239d0`. Run
`bbd89b98-7142-40d2-a809-22e2d4d7a881` persisted `agent_managed`, while the
Standard comparison and earlier Cedar Charge Goal still persisted `standard`.
The Goal remained at assignment revision one and context revision eight.
The managed response again created no tracking, added unlabelled dependencies
and offered to make a checklist after more input. Both runs finished at context
revision two; neither exercised compaction. Agent memory and learning remained
disabled. Standard was restored and the UI confirmed **All changes saved**.

The root changed the existing capability pointer, rather than the employee
request, to guide starting or reusing to-dos during authorized multi-step work
and leaving missing inputs pending. Live retests remain open; the prompt change
adds no permissions or deterministic intent detection.

At 19:32 UTC, Luna submitted the unchanged Willow Hotels request: “For our
pretend Willow Hotels, find three UK laundry services that say they handle
hotel linen. Give our manager a short comparison using their own websites,
with links and any gaps, and keep a copy in our documents. Do not contact
anyone or get quotes.” Thread `d9895246-1f14-4f4f-bab0-7fdaa7e4ea01`, run
`6c7ddb89-d25f-4a5e-8d5e-4fba7015aa69`, completed with seven recorded
DeepSeek V4 Flash main calls, three searches, five fetches, knowledge listing
and document composition. The separate completion review used DeepSeek Flash.
No contact or quote request tool ran. The report compared Johnsons, Elis and
Hospitality Linen Services and saved published file page
`278ed827-6f09-4e58-bd09-08955fdfd764`, version
`42ba0879-e7ff-4676-a7db-5a907e9aeb75`, in the agent's private Documents space.

This is **partial**, not a complete research/document pass. Independent
checks of the linked primary pages found that Johnsons' homepage names
customers despite the report saying none were named; HLS's own fetched footer
identifies Apex Hotels Ltd despite the report calling it small/independent;
and the report ranks scale using peak-period versus weekly item counts.
Sources: [Johnsons](https://www.johnsonshotellinen.com/),
[Elis](https://uk.elis.com/en/market-sectors/hospitality), and
[HLS](https://www.hospitalitylinenservices.co.uk/). A different returned page
was empty despite its successful fetch receipt. Search/tool execution does
not establish factual synthesis quality.

Luna verified that the assistant actually supplied
`/knowledge-base/pages/278ed827-6f09-4e58-bd09-08955fdfd764`; this was not an
evaluator-constructed link. It opens a readable inline table through the chat
interceptor, with horizontal scrolling, but direct navigation returns 404.
The inline overlay incorrectly still said **Still writing** after completion.
The normal Documents folder lists the saved file and Version 1, but shows
**Preview unavailable**, including after one Retry. The original version is
preserved for correction/retention testing. Root assigned the document
navigation, published preview and progress repair as one Sol tranche.

Final app-auth gates at `19074230b` passed on Minis: 28 MCP-client, 509
MCP-manage, 104 client-core, 17 focused API and 2,350 admin tests, all with zero
skips; 40 typecheck and 40 lint tasks; and headless provider-denial, masked
synthetic-key recovery and Cancel checks. The focused API gate rebuilt the
worker prerequisite. These remain fixture/source evidence until deployment.

The first natural correction was then sent once in a fresh Hotel conversation:
“Our buyer spotted problems in the UK hotel linen comparison you saved for
Willow Hotels. Johnsons’ homepage names customers, and Hospitality Linen
Services appears to be owned by Apex. Please check the saved report against
their websites and correct it. Don’t rank providers using figures measured
over different periods, and label anything you can’t verify. Keep the
corrected copy in our documents and briefly tell me what changed. Do not
contact anyone.” Thread `1f4c4d4b-64f0-4e52-bdc3-faf7030f9a2f`, run
`00a9ab80-415e-4d4e-90b0-63820683aa6b`, found and read the correct saved report
before failing with **An admitted document version was revoked**. The user
saw only a generic assistant-service error. No correction or improvement is
credited. Its five main calls used DeepSeek V4 Flash; no provider switch or
external contact occurred.

Source diagnosis found that the read projection omitted `sourceContentHash`.
It therefore recorded a hash of the derived HTML, while subsequent source
revalidation correctly expected the persisted Markdown byte hash. The source
repair `69cc313e8` selects that scalar and leaves authority checks unchanged.
Minis' real PostgreSQL gate passed 6/6 with zero skips, including the complete
Markdown-read-to-provider-revalidation path and changed-hash, deletion and
sibling-team refusal; worker lint/typecheck each passed 32 tasks. The original
published report and saved document session remain intact. Root independently
confirmed the session was already `saved` with 3,824 characters despite the
stale writing UI. The separate preview diagnosis found an em dash in the
filename was emitted raw into an HTTP response header.

The combined worker build at `766baf5b3` passed 32 tasks. Its full unit gate
passed 2,090 of 2,093 tests, zero skips, with three DeepCRM fixture failures
also reproduced in CI: the old fake omitted `project.findMany` required by
selected-team scoping. This failed run is preserved. The corrected DeepCRM fixture set at
`3a40626df` passed 26/26 with zero skips and 64 lint/typecheck tasks on Minis.
Final integrated CI remains required before delivery.

The independent Goal access-resume check exposed a sibling-team blocked-room
gap in addition to an incomplete positive test fixture. The repair at
`f89ee5b20` verifies current membership and the blocked run channel inside the
selected team before passing that team into MCP scope resolution. A real
database counterexample failed before the repair; afterward all three focused
API cases and 108 build/lint/typecheck tasks passed. Owning-team hidden system
homes resume exactly once; sibling-team and revoked-member cases remain
refused. This is source/fixture proof, not a successful production Goal resume.

The prompt regression suite was split along guidance/history responsibilities
at `f75d047ec` to meet the code-size limit. All 31 test bodies and expectations
are unchanged; 31/31 cases and 64 lint/typecheck tasks passed on Minis. This
refactor does not alter the model prompt.

The document recovery tranche at `799b1225f` passed 61/61 focused cases with
zero skips (25 worker, 19 admin, nine API, eight runtime) and 41 Turbo tasks on
Minis, including the worker build. The real API/storage headless journey passed
folder, canonical link, page-only bookmark and chat entry at 1280px and 390px.
Root inspected the desktop bookmark and phone chat screenshots. The browser
fixture uploads the saved Markdown file shape; separate PostgreSQL cases prove
actual composition, fenced save and completion publication. This is not a
production or model-quality pass. Final typecheck passed 40/40 tasks; combined CI remains open.

The repair uses an ASCII-compatible download header with the original Unicode
filename parameter, canonical document receipts, and authorized hydration of
content-free completion events. It also prevents delayed responses from the
previous conversation populating the current one. The browser tests exposed two
bookmark issues: the redirect must resolve before the navigation shell mounts,
and entering the Knowledge directory must not repeatedly clear the home found
by a page-only lookup. The shared directory entry effect retains normal entry
and Back behavior; no second document surface was introduced.

The custom-app transport recovery at `f41fc1649` passed 522 MCP, 2,351 admin
and one focused API case with zero skips, plus 80 lint/typecheck tasks on Minis.
Headless desktop and phone save/reopen checks passed on the same final source.
The control changes HTTP/SSE only for eligible owned custom connections and
retains the endpoint and credential binding. Existing owned legacy entries
with `appSource=nessie` are covered by a PostgreSQL case. Retry reads the current
catalogue binding and creates a fresh one-shot MCP manager. No production
connection has been changed or reclassified as passing from these fixtures.

The pre-integration CI run `37681409788` at `7be242252` was cancelled after its
executor job stopped producing output during `apt-get update -qq`, before
application tests began. Its other worker/API/build/image/smoke/static jobs
passed, but the run is not a green acceptance gate. The earlier executor job
at `766baf5b3` passed in 2m23s on identical executor package inputs. The final
integrated revision requires a fresh complete CI run; no checks were bypassed
and no application-test timeout workaround was added.

The integrated `c45925fe9` source passed a fresh worker build, 62 focused
cases with zero skips across 42 Turbo tasks, and both headless browser suites
on Minis. Document folder/canonical/bookmark/chat entry passed at 1280px and
390px; custom transport save/reopen also passed. Root visually inspected the
integrated desktop bookmark and phone chat screenshots. Owned servers stopped,
5784/5785 had zero listeners afterward, and the shared database remained healthy.

CI at that source exposed missing Spanish transport labels and two stale
source-structure assertions in the broader admin suite. The Spanish-only fix
`11cdba34d` passed all seven locale checks and 15 translation tests on Minis.
The assertions now follow the shared Knowledge directory hook and classify the
pure bookmark redirect as structural (`9245ca0e9`); the full admin Turbo suite
passed 2,350/2,350, zero skips, plus 22 targeted assertions and changed-file lint
on Minis. The executor leg succeeded on this fresh runner. A separate review reproduced Apps showing sibling-team connection
metadata to both-entitled owners and members; its canonical-scope fix at `94f8ef43a` passed all 524 MCP tests with zero
skips on Minis. The before-fix owner/member cases each exposed three extra
sibling connections; afterward selected-team connections/capabilities/agents
are isolated while personal accounts and the system PA retain their intended
behavior. Final static and integrated CI verification remain pending.

Supplementary regressions ran on Windows Minis at
`40262657adb75f36519d61b1dfdc8a54c7a97404`, sequentially with Turbo concurrency
1 and the isolated migrated `fullsend_deepwater_20261007` database. The Goal,
generic-worker, context-state and memory gates passed with the counts above;
counts overlap and must not be summed as distinct tests. Both Standard and
Agent-managed strategies preserved the exact goal over deterministic 60-turn
maintenance, reload and continuation. Archive tests checked exact spans and
live revocation; worker fixtures checked inherited model/effort and actual
scoped database effects. Managed-policy tests used synthetic receipts and
fixed oracles. They establish controller invariants, not live model quality,
production recall or measured self-improvement. The wider worker learned-recall
database integration was not run in this supplemental set.

The current audit verifies Hotel researcher creation, actual main DeepSeek
calls, generated form and synthetic secret persistence, supplied-data spreadsheet
creation/export, text-chart accuracy and explicit Goal admission/Pause/Stop.
It does not yet verify a
completed research workflow, successful workers, a DeepWater report or memory
improvement. Those requirements remain open above. Source fixes cover model-picker recovery,
DeepSeek wire compatibility, truthful terminal billing errors, same-team
DeepWater origins and cancelled-card rendering. The separate Ledger branch
owns tariff admission, exact cache accounting and planner dispatch refusal.
Existing automated Goal/context/worker/memory checks are supplementary proof;
they cannot close the real-provider cases blocked by deployment configuration.

Every relevant inventory entry must have a precise disposition: passed with
run/receipt/result evidence; failed with reproduction and retest; unavailable
because of a named prerequisite; or structurally inapplicable to the exercised
role. A workflow-only operation cannot be credited as a conversational tool.
Do not label an unattempted tool unavailable merely because another test failed.

Code fixes require focused tests and visual checks on the relevant host, one
integrated green PR, merge, exact deployed revision, then fresh production
conversations. Local tests, CI, merge and deployment are separate proof tiers.
Keep the evaluation open until the requested capability matrix has been
audited; infrastructure repair alone is not the requested outcome.
