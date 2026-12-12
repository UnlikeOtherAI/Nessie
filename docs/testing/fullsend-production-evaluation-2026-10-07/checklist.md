# Tracked acceptance checklist

[Evaluation overview](overview.md)

## Tracked task list

Checked means independently verified at the stated proof tier. An unchecked
item remains outstanding, including an attempted case blocked before execution.
The per-operation checklist is the [full tool inventory](../fullsend-tool-coverage-2026-10-07.md);
its initial 258 conversational built-ins are not 258 successful tests.

The completed repairs merged through PR #1158 at `23e6600ee` on 8 October,
09:16 UTC, after all required checks passed on `3b1759bdd` (CI `37753336604`,
Desktop CI `37753336679`). This includes context identity, atomic message/wake
persistence, reminder controls, research delivery and typed live-authority
recovery. The original 19 API fixture failures were repaired without weakening
the authorizer guard; the full canonical CI suite passed. The normal deployment
completed successfully (`37755496942`). Independent inspection confirmed API,
admin and web healthy and worker running on image tag `23e6600ee`, with the
verified identical-tree image revision `3b1759bdd`. Remaining acceptance and
follow-on changes continue separately.
Historical attempts below retain
their original results. An unchecked box is not silently converted to a pass by
a source fix, fixture, prerequisite disposition or the instruction to finish.

Follow-on PR #1162 merged as `18bb2f355` and deployed successfully through
`37789203930`; all four runtime images were independently verified on that tag.
Live spinner transitions and saved-preference review/correction/recall results
are in the [post-release acceptance record](post1162-live-acceptance.md).

### Primary acceptance: the agent chooses how to do the work

The user's priority is spontaneous, useful feature use from ordinary employee
requests. The agent must recognise when a multi-step job benefits from saved
tasks, a form, an app connection, a document or a worker. Clicking those controls
manually is supporting UI proof only. A prompted demonstration cannot replace
the first uncoached attempt. DeepWater is limited to one small live test and
the requested progress-card improvement; everyday knowledge work stays primary.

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

- [x] Create Packaging Scout through conversation and open its own chat;
  the earlier duplicate-creation defect remains open. Its first business request
  on 8 October was blocked before tools by expired DeepSeek provider credit.
- [x] Create Hotel Operations Scout through conversation and open its own chat; persisted DeepSeek V4 Flash selection verified.
- [x] Create Market Scout through conversation and open its own chat. Its
  saved model is V4 Flash. The separately promised two-tool restriction failed:
  a positive-only policy retains defaults, and Access shows 357 tools.
- [x] Research a bounded product comparison with official sources: Market Scout
  searched/fetched Help Scout and Front, rendered links/table, then corrected
  the identified SCIM contradiction and shortened it after feedback. Supplier
  coverage and comprehensive factual accuracy remain separate checks.
- [x] Display supplied comparison data correctly in the conversation; the
  laundry chart probe rendered text bars and a correct cost-per-room table.
  Rich chart widgets and researched values remain separate cases.
- [ ] Save a sourced report in Documents; reopen it and update it through chat.
- [x] Create an Excel spreadsheet in Documents with researched values/formulas;
  Market's three-tab CedarDesk workbook reopens and exports with seven monthly
  and annual formulas. Its readability correction failed and remains open.
- [x] Export/reopen a supplied-data spreadsheet and independently reconcile
  formulas and totals in its XLSX and native Excel. Default narrow columns
  clip several headings; researched-data and formatting quality remain open.
- [x] Render a data-entry form, reject an empty submission, save fictional
  values and recover its answered state after reload (`1fb8a4de`).
- [x] Give field-specific validation guidance and complete the agent's
  follow-up after form submission: the 8 October maintenance trial marked
  each empty field Required, persisted the answered form after reload and
  saved a brief with the supplied details. The native document reopened.
  Earlier generic-error/history failures remain recorded; the successful
  retry's incomplete stream metadata is a separate presentation defect.
- [x] Render secure secret capture; save a synthetic trial value through it.
- [x] Verify saved secret metadata and absence of the value from chat/receipts.
- [x] Create, display and update durable to-dos; the corrected opening case
  persisted one completed linen-volume step and eleven pending steps, verified
  in the reopened To-dos UI. Spontaneous creation on the initial request failed.
- [x] Show animated running steps, static waiting steps and completion ticks in
  live to-do detail and conversation cards; completing maintenance updated the
  mounted card to two of five and then Open without reload on `18bb2f355`.
  Incorrect checklist-wide per-step counts remain a separate repair.
- [x] Save a fresh handover note, correct unsupported repair wording in place,
  and reopen version 2 of the same page through its card. See the
  [post-release receipt](post1162-live-acceptance.md).
- [x] Reuse the saved Duty Manager checklist document in a fresh conversation:
  Saturday's independent five-step instance is all pending; Friday remains two
  done/three pending (`abae81fe`, source page `74f916da`).
- [x] Instantiate a manually saved native template in a fresh conversation:
  `b8842bfb` retains template `8a536ece` version 1 and five pending steps.
  This proves persistence only; the full dated-reuse conversation failed.
- [ ] Save a shared native template through the agent and finish dated reuse
  without duplicates. Clean-chat proposal was refused; dated instantiation
  triggered a redundant child conversation and a separate provenance failure.
- [x] Manually create/reopen a private template, persist user step changes after reload, and cancel an unchanged copy (supporting UI proof only).
- [x] Discover the existing Linear account from an ordinary work request;
  workspace/team/project reads were then refused before provider dispatch.
- [x] Manually verify Linear's catalogue entry, existing personal connection and 67 cached capabilities.
- [x] Manually open and cancel the unconnected Atlassian app's audience/authentication review pop-up.
- [ ] Open the actual app setup overlay with accurate capabilities/login state.
- [x] Exercise another relevant app discovery case and unavailable-app handling;
  Asana and Sentry returned honest unavailable results, Jira reached an offer.
- [x] Record real OAuth prerequisites separately from a rendered connection offer:
  Data Parrot completed OAuth token exchange twice, then rejected MCP discovery
  because its account lacks a linked HubSpot account. This is a recorded blocker,
  not successful connector acceptance or a read-only deal review.
- [ ] Recover a rejected Linear credential through an accurate sign-in flow.
- [x] Connect Sentry through its official HTTP endpoint and finish a read-only
  error review. Run `ce9863a2` discovered its paginated operations and read
  organisations, projects and unresolved issues; ten verified Flash calls and
  no writes. The reply overstated causal conclusions; correction `97645f64`
  labelled hypotheses, but concise-answer quality remains partial.
- [ ] Finish a strictly read-only HubSpot deal review with real source records;
  first attempt returned no data and exhausted its execution allowance. A fresh
  Data Parrot setup and one Reconnect both failed at the provider's OAuth
  transaction page; the card also incorrectly says no sign-in is required.
- [ ] Cover landing-page sales, marketing, support, finance, operations and HR cases.
- [ ] Exercise applicable projects, tickets, memory, schedules and communication tools.
- [x] Cancel the new test reminder through ordinary chat, then independently
  verify its cancelled state and zero pending reminders across all five trial
  researchers. A fresh live Details/reload/manual-cancellation trial also passed
  on `18bb2f355`; delivery remains untested.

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
the card is plain text, not a usable document link. The spreadsheet was independently reopened through Documents → Agents →
Hotel Operations Scout. Values persist, but default column widths clip labels
and occupancy appears as `0.7` rather than a percentage. Update and correction
remain separate checks.

### Reminder baseline and cleanup

The unchanged ordinary ten-minute reminder request ran in thread
`fd721a5a-6e48-426c-aa4e-44abfa9f9891`, run
`3c5a2496-9f76-48e9-8534-b93571f7077f`, on deployed `64aad9507`. Seven actual
DeepSeek V4 Flash main calls loaded scheduling, read an empty schedule list,
then failed `schedule_task` with “schedule.at must be in the future.” The exact
rejected timestamp was not retained in the bounded receipt preview. The agent
recovered with `check_back_in`, persisting reminder
`0f6a0400-a008-4a28-ab21-4d3da52ff55a` due at 21:49:28 UTC, exactly ten minutes
after creation. It acknowledged that reminder in chat but invented a claim that
the person supplied an hour. This is an agent self-wake without an effective
human identity, not a successfully created person-owned scheduled task.

The exact follow-up, “Cancel that linen-volume reminder. We don't need it any
more.”, started run `10956fdd-6e71-4f99-908f-95a17b5679eb` and failed before tools
with the known missing `reasoning_content` HTTP 400. Source review found a
separate gap: the scheduled-task list/cancel operations cover AgentTrigger;
AgentReminder cancellation is available only for ticket work. Conversation
Details offered no reminder control. Root administratively cancelled only this
synthetic row before it became due, guarded by reminder/thread/agent/creating
run ids and pending state: one row became `cancelled`, reason `person`. This
cleanup is not evidence of a working cancellation tool or UI. No recurring
schedule was created; no reminder delivery or external contact occurred.

The source supplies a clock rounded down to the hour and tells the model to
resolve relative times against it. At 21:39, adding ten minutes to that supplied
21:00 clock yields a past time; this establishes the faulty clock contract,
without claiming the unavailable exact argument. Root prompt correction
`61cef70dc` supplies the exact preparation instant outside the stable anchor.
Minis worker build and typecheck each passed 32 tasks; the focused model and
scheduling gate passed 73/73 with zero skips, alongside lint and Markdown checks
at `768555a3c` (final `5e8b2c882` changes only EOF whitespace). The unchanged live
reminder/cancel retest subsequently passed on deployed `23e6600ee`: the unchanged
request created `639cdb81-c93b-43ee-9a79-b8ba6cf0219c` in run `cfb7fcb8`, due
599.989 seconds after creation. The unchanged cancellation follow-up ran
`list_check_back_ins` then `cancel_check_back_in` successfully in `0e00a5a1`.
Independent inspection confirmed status `cancelled`, reason `person`, and zero
pending reminders across the five trial researchers. This time no administrative
cleanup was needed. Delivery remains untested because cancellation preceded it.
That earlier Details route defect is now closed by the fresh `18bb2f355`
production trial: header entry, section changes, reload, direct cancellation
and return all retained the same conversation. The independent persisted result
was cancelled/person with no firing; see the post-release acceptance record.

### Explicit goals and context

- [x] Reach and submit Set goal from the real composer; record the billing refusal.
- [x] Activate an explicit assignment with a persisted Goal owner (`34bad232`).
- [ ] Make the explicit Set goal doorway reliably bind a Goal before doing work.
  Fresh bakery run `c190977b` researched without creating a Goal and stopped at
  its technical allowance. Typed composer intent and admission are under repair;
  the earlier successful assignment does not erase this regression.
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
- [x] Expand real-runtime fixture proof for protected assignments, successful
  resume, immutable inherited settings, criterion-linked completion and exact
  archived bytes: Goals 113/113, generic workers 111/111, context 62/62, zero
  skips, with source revisions and diagnostic history in the
  [expanded proof](../fullsend-goals-context-completion-2026-10-08.md).
- [x] Run existing goals, context-strategy and personal-todos headless UI gates on Minis at `d9d8060e`; [supporting browser evidence](../fullsend-browser-support-2026-10-07.md) records exact scope and limits.

### DeepWater from Nessie

The user reopened one small public-source hotel-laundry test and requested a
live progress card. The earlier terminal-delivery follow-up remains separate
and unintegrated. Do not expand this into a broader paid research campaign.

The manual composer test created Nessie run
`16259f3b-134a-4673-84a7-9a61c51eb7c3`, Ledger `rs_20ffe96c78c725b0`, and Water
`b9018798-e8bd-43ae-b417-92aff492d485` in private conversation
`4d1079a1-676f-416b-b712-6927b3d764f6`. It uses a pretend 40-room hotel, public
sources, Light/Brief/Plain settings and no publication. This is UI launch proof,
not spontaneous agent discovery. At 23:06 UTC on 7 October, Nessie still showed
Researching with no report artifact or failure; reopening recovered the same
run. Water's earlier snapshot had completed core research while the full report
was still synthesising, demonstrating the need for early-summary access.

On 8 October the same production card reached Finished with 19 sources and
report/source download controls. Its Documents link opened saved page
`179cee76-da67-5d43-a663-4d373d390fe2` in My Docs. Delivery and the doorway work,
but the report renders as one plain-text paragraph with literal Markdown,
tables and `report-visual` data. It is also far longer than the requested short
comparison with two or three useful sources. Treat this as partial acceptance;
formatted rendering and concise output still need verification. Both downloads
were subsequently checked: the Markdown contains 19 references and the CSV's
19 unique source URLs match exactly; hashes and archived evidence are recorded
in the [8 October retest](everyday-retest-2026-10-08.md).

The implementation and local rendered-flow checks below are complete through
`dac16fad8`, integrated at `e222f7094`. The [rendered verification receipt](../deepwater-progress-card.md)
records real local API/database research and reminder journeys, plus the
production renderer with HTTP/socket fixtures for Docs and to-dos, at desktop
and phone widths. Both to-do surfaces prove an animated running indicator,
stationary waiting steps, completion ticks and terminal status refresh. These
are not deployed-provider acceptance: the production boxes stay open until the
combined release is deployed and the affected surfaces are reopened. No second
paid DeepWater job is authorized by this receipt.

- [ ] Display Setup, Search, Research, Compile summary and Compile final report in
  one shared progress card, using real backend state.
- [ ] Show a spinner only for active work and ticks only for completed work.
- [ ] Make the saved summary accessible before the final artifact finishes.
- [ ] Finish summary-only requests after the summary, without final-report work.
- [ ] Preserve useful saved results through final-stage failure or cancellation,
  subject to current access checks.
- [ ] Verify desktop and phone states, reload recovery and result doorways.

- [x] Enable DeepWater in FullSend through Apps and confirm the saved team setting.
- [x] Open Research from the composer and submit a synthetic public-source brief.
- [x] Persist a Nessie brief and receive Ledger's research identifier from the project-channel path.
- [ ] Ask for useful deep research in Nessie and observe whether it discovers DeepWater.
- [ ] Explicitly request DeepWater in a separate ordinary product-level case if needed.
- [x] Verify a real DeepWater job was created with the expected user/team scope.
- [x] Show coarse running status and elapsed time in the Nessie card; detailed
  stage progress and early summary are deployed in `18bb2f355` with local proof,
  but their active-provider acceptance remains open.
- [x] Reopen the conversation mid-job and recover the same running card.
- [x] Show the completed report and source count in the card; independently
  download and check the report and source CSV, including matching source URLs.
- [x] Open the report from its card and inspect the actual content; formatting
  and requested brevity fail and remain repair requirements.
- [x] Save the report in Documents and verify the persisted page is reachable.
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
- [x] Explicitly retrieve a preference in a fresh conversation and identify
  the actual saved memory used: Market run `3f2451df` called `memory_search`
  and recalled Thought `b628baa9`, then corrected its answer.
- [x] Apply that preference spontaneously in a fresh conversation. Initial
  Market run `9aef5ce1` failed; post-release `454cb816` used three decisions,
  correct arithmetic and an injected recall receipt for Thought `b628baa9`.
- [ ] Repeat across a verified compaction boundary; retain source and scope.
- [x] Inspect the memory-review doorway; Market's Memories tab says the service
  is disconnected and does not expose the successfully saved local Thought.
- [x] Make the saved preference reachable for review and correction from its
  owning memory surface. Production Docs → Market Scout → Memories exposes it
  while Remember remains disconnected; the correction saved successfully.
- [x] Correct an outdated saved preference and prove later answers use its
  replacement. Thought `3f58bed0` replaced `b628baa9`; a different fresh printer
  task (`df03017e`) recalled only the replacement and used two decisions.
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
- [ ] Verify terminal brief-action delivery after deployment; the canonical
  immediate-delivery path has passed local database and rendered-flow checks.
  A second paid DeepWater job is not part of this acceptance run.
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

Cleanup progress on 8 October: 13 clean, completed FullSend worktrees whose
tips were already ancestors of `main` were removed, along with 12 matching
remote branches (one remote branch was already absent). The cleanup first
checked tracked, untracked and ignored files and excluded every worktree with
local evidence. Current release worktrees, unintegrated branch tips and
unarchived evidence remain preserved; the overall cleanup box stays open.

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
passed explicit lint/typecheck. See [exact revisions and proof limits](../fullsend-checklist-lifecycle-2026-10-07.md).
Memory consolidation passed 69/69 cases, zero skips, including the run-bound
reply/trigger regressions; its source build/lint/typecheck passed on Minis.
These fixes do not demonstrate real-provider task discovery or Remember recall.

UOA PR [#87](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/87)
adds the existing credential lifecycle to selected-product Billing. Fifteen
Admin tests, ten API tests, builds/lint/typecheck and two desktop/mobile
headless flows passed on Minis. API storage was mocked; no key was issued.
Production deployment and authorized installation remain separate requirements.

The [Documents UI evaluation](../fullsend-documents-ui-2026-10-07.md) independently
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
misclassified that stop. The [reference discovery repair](../../plans/2026-10-07-designer-reference-discovery.md)
and typed allowance-stop repair merged in PR #1148; production verification is
still pending.

Hotel creation did succeed after its proposal was accepted and its queued
continuation ran. Agent `8174522d-bc8b-4506-9b6f-90de661d9580` is private and
saved with `deepseek/deepseek-v4-flash`, low effort and Standard context. Its
[first uncoached business request](../fullsend-live-hotel-2026-10-07.md) failed
before any tools: Ledger's DeepSeek dispatch rejected the tariff/request bound.
The attempted model route is verified; successful DeepSeek inference, useful
tool selection and hotel work remain open. The [Market record](../fullsend-live-market-2026-10-07.md)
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
