# Repair verification and completion criteria

[Evaluation overview](overview.md)

## Completion criteria

### Deployed repair and current acceptance

PR [#1151](https://github.com/UnlikeOtherAI/Nessie/pull/1151) merged at
`7ba5ccfbeb9b66a8cfdbeb26e6de8fc98ad87f0e`. All twelve required checks passed
on the identical-tree branch revision `71ac0832a`; CI `37695360962` and
Desktop CI `37695360971` succeeded. Worker unit coverage was 2,099/2,099 with
zero skips, and both worker database shards passed. Deploy `37698736416`
succeeded; API, worker, admin and web image tags match the merge revision.
The public `/api/health` and `/api/health/ready` checks confirm API health,
database readiness and worker up. This establishes release health, not a pass
for every live acceptance case below.

On 8 October (Europe/London), the unchanged onboarding correction was resent
as message `a458c763-61ae-4055-822a-45b8ef947e29`. A fresh explicit Cedar Charge
goal was submitted through Set goal in conversation
`16db1f23-fd6b-469a-b417-6b9862f7b78c`, message
`25b28e53-186b-4779-8ae6-969488a463bf`. Both started successfully. Their
subsequent results are recorded below; actual compaction and completed research
deliverables remain unverified.

The new integration branch is `codex/fullsend-research-progress`. Separate Sol
worktrees own the requested DeepWater card, its actual backend stage/summary
contract, and the everyday pending-reminder list/cancel gap. Root owns prompt
wording and live acceptance. The Nessie tranche is not deployed. Supporting
Ledger PR [#60](https://github.com/UnlikeOtherAI/ledger/pull/60) merged at
`e1d34826cea8da9d9aec6bfaa7035dc935a2ebf3` after all required checks passed.
Normal Deploy `37706915704` succeeded. Root verified running API/admin
containers, database readiness and the deployed research-contract source hash.
Water PR [#203](https://github.com/UnlikeOtherAI/water/pull/203) merged at
`f36afe86e8558d5d625dfdfc8e1451ee9fa66813` after full CI `37708639417`
passed all four shards. The earlier run reported an uncaught database termination
despite passing assertions. A demonstrated reader-process teardown ordering gap
was repaired and its five lifecycle tests passed on Minis; the original error's
cause remains unproven. Normal Deploy `37709067417` succeeded. Root verified
the public API health response, running container and deployed stage-source hash.
The deployed checkout has no Git metadata and its image uses a local tag; an
independent image revision-label check was unavailable.

Final backend source gates on Minis passed: Nessie worker 101/101, API 30/30,
runtime 99/99 and 96 build/lint/typecheck tasks; Ledger 31/31 and static gates;
Water stage checks 74/74 plus the five lifecycle checks and static gates. Each
focused suite had zero skips. Root integrated the final native-document test
assertion. These source checks do not replace live stage/early-summary proof.

### First post-deployment results

- Onboarding run `aa907616-3d72-439d-b2d6-beabb5a516cf` completed ten actual
  DeepSeek V4 Flash main calls. It read and edited the existing document,
  saved version 2 and posted an update form with all four workstreams open.
  The canonical Documents page reopens with clean text. The live Saved preview
  contains overlapping text fragments, so preview fidelity fails. The old
  completed planning to-do remains; no new actionable to-do was created.
  Submitting this model-designed form empty was accepted because its input
  was optional; it is not evidence of required-field validation.
- Cedar Charge root `9abf776d-7715-4341-a2ca-41bf61b403a1` created Goal
  `d7a14a60-ebb8-4b12-8a39-1e8864e346aa`, five criteria and an open five-step
  checklist, then delegated three research angles. All 15 worker requests and
  six parent requests carry `deepseek-v4-flash` and Low effort in their stored
  provider-wire metadata. Workers' reported `deepseek-flash` is the response
  alias, not a different requested route. Workers searched and fetched pages
  but did not complete their assignments. The root stopped at shared budget
  admission: 59 confirmed reservations, no unknown reservations, 199,569
  tokens and 21 inference calls against a 256,000-token ceiling. Remaining
  capacity could not admit the next call. No worksheet or recommendation was
  delivered. Root context revision 9 and 91 archived evidence rows establish
  persistence, not a compaction or archive-retrieval pass.
- Dashboard update `77a34d12-0ffc-4b44-9048-cee3d86058e7` failed after three
  V4 Flash calls with `Context authority was revoked`; no sheet mutation was
  attempted. An unchanged retry then updated the same spreadsheet
  `992b8ddc-750f-414c-b082-a657949c5f6f`. Reopening through the returned URL
  visibly shows 28 booked, 34 ready, two open jobs and recalculated rows.
  Headings still clip, occupancy remains `0.7`, and the new card repeats the
  unsupported claim that aggregate readiness guarantees room allocation.
  The unchanged retry was `9e2bac3a-2449-44ff-90f2-5bf4cbd12b53`. A natural
  follow-up correcting those assumptions and requesting readable headings and
  percentage formatting failed again: `1a2efc30-000b-4943-979f-28cedbb1a76b`,
  `Context authority was revoked`, after four catalogue calls. No correction
  was applied. The intermittent access failure remains a reliability defect;
  source diagnosis is queued behind the reminder verification.

The user subsequently requested Setup first. The revised research-card fixture
at `2d7e6cb4c` passed 58 focused tests and 20 desktop/phone states on Minis,
including opening the early summary while final compilation remains active.
Typecheck, changed-file ESLint and Markdown lint passed. Full admin unit coverage
was 2,353/2,353 with zero skips before the fixture-only revision; it was not
needlessly repeated. Both active-edit-to-Saved browser flows passed with clean
final document text. Root integrated the verified preview and stream repair.
The revised preview was shown to the user and layout approval requested under
the UI skill before production wiring. Backend contract work continues in
parallel. These fixture checks are not production acceptance.

Onboarding partial update `80d2b57c-2476-4f27-9811-8e112a29a6e6` completed as
run `92e913f9-b612-4159-a6b3-04c72cb30623`. The agent read and edited the same
document, saving version 3 with Alex, Monday 09:30 and the training room.
All four workstreams remained open; Monday shift times remained an explicit
induction dependency. The reopened Documents page correctly renders that
table. This is same-conversation correction/context proof, not durable memory
or self-improvement. The live edit popup reproduced the already-diagnosed
overlapping-text defect. The reply also included a literal `link=` label in
its URL target, yielding a broken nested route. Root clarified that distinction
in the shared prompt; fresh post-deployment verification is still required.

The one small DeepWater run completed and delivered at 23:21:52 UTC, with 19
sources, full-report file `bb5c611f-8c40-4fbc-9e6f-f186ff83f024`, source file
`39459004-d201-4781-bfda-a6d2841d1fa1`, and Documents page
`179cee76-da67-5d43-a663-4d373d390fe2`. It survived the intervening deployment.
Root opened the actual page from the Finished card. The report remained
private, but its native document body rendered raw Markdown as one paragraph
and substantially exceeded the requested short comparison. The importer fix
uses the existing safe Markdown projection; unsupported `report-visual` fences
remain an explicit rich-figure gap. Download controls are visible, but their
bytes have not been checked. No new paid DeepWater run was started.

### Everyday work and agent creation follow-ups

The unchanged opening-dependencies request was rerun in fresh conversation
`22ebccc0-6f06-41e1-8b5f-c292110ca126`, message
`f43e71df-5408-4872-88af-1618432f09cb`, run
`312b26b7-ab60-4946-8461-c0a917fae014`. It completed with one V4 Flash main
call, zero tool calls and no persisted to-do. It invented a floor-plan to
checklist to linen-volume chain and offered tracking only as a next step.
The persisted context contains both the existing tracking pointer and its
missing-input instruction, so this is a model behavior failure despite admitted
guidance. Root revised that existing pointer to distinguish real deliverables
from planning steps and require useful tracking before replying. No permissions
or deterministic intent matching changed. The same request needs a fresh
post-deployment retest; no behavioral pass is claimed for the prompt edit.

The natural correction in the same opening conversation created a real to-do
`59cda92c-eb34-4687-bdf7-76d6770e3c8b` and tracker document
`16d80fa4-f7d8-409d-87b9-ed161383c101`; all twelve steps initially remained
pending. Supplying only the fictional linen volume, 120 kg/day, in message
`faa6941f-11d8-4ec3-8367-c264d5214af4` completed run
`cb87ab44-eb53-475e-83f7-8dba1a7daf3f`. The saved to-do and its reopened UI
both show exactly one completed step, Linen volume known, and eleven pending.
The laundry booking stays pending with a note that its information dependency
is resolved. No contact or booking tool ran. This verifies useful persistent
progress and same-conversation feedback adaptation, while the initial failure
to create tracking spontaneously remains a failed case. It is not a durable
memory or cross-conversation learning pass. The live document preview still
reproduced the overlapping-text defect awaiting deployment.

The fresh Cedar Desk setup request in conversation
`3aa545d8-5de8-4b9f-b2b8-adfc5d023ce2` produced a proposal, which was accepted
once. Market Scout `e8a6d415-87e5-4be6-9e5c-4ea506ca6404` was saved with a
private home and DeepSeek V4 Flash, confirmed on its agent page. Its private
home was opened successfully. Creation is
only a partial pass: the proposal and completion promise web search/fetch only,
but its Access surface shows 357 enabled tools including mailbox and connector
categories. The bounded read-only research below proceeded with explicit
no-contact/no-outside-write instructions. The stored policy is only `{"web_search": true}`:
creation persisted it correctly, but omitted keys retain catalogue defaults.
Root clarified sparse-map semantics in the create/update tool descriptions;
this does not itself fix the already-created agent or prove corrected behavior.
Avatar generation separately failed with an image
provider invalid-key response. Repeated setup narration and duplicate proposal
text remain communication-quality defects.

Market Scout's first bounded public comparison ran in conversation
`05749758-cde8-4220-9970-d8ae496cd808`, run
`5739984a-0b30-41eb-b284-2c61297775a4`. All twelve stored main requests name
DeepSeek V4 Flash with Medium effort. It completed six searches and seven
fetches, rendered a comparison table with official source links, and performed
no contact, sign-up or outside-write action. Its initial answer was longer than
requested and contradicted itself about Front SCIM availability. The
[official Front pricing page](https://front.com/pricing) lists SCIM on
Professional, agreeing with the table but not the later advice. A natural
five-row/three-decision correction was submitted as
`824b717b-c781-4df7-92ff-38e20ffa2751`. Follow-up run
`34ebd5e3-94e7-49b8-9c20-02f53d1763c0` completed, fetching four pages and
performing one search. Reply `e9b74556-5e78-4d0a-8c2b-ccbf81726a95`
correctly places SCIM on Professional and renders exactly five comparison
rows and three decisions. No contact or signup action ran. This is a pass
for the specified correction and response-shape feedback, not comprehensive
pricing accuracy or durable cross-conversation learning.

The next ordinary request asked for a decision note and reusable headcount
spreadsheet. Run `bc561da9-5958-423a-8370-5b141df5d7dd` saved spreadsheet
`8ce81ae3-4372-4802-b9ed-2d6d12fa5440`, then terminated during inference at
00:23:54 UTC before the document compose tool executed. Preview text was not
a saved document. Ledger restarted shortly afterward during its normal deploy;
timing alone does not prove the cause. Unknown inference usage prevents a safe
automatic retry until reconciled, and this terminal path clears crash-resume
state. Generic unexpected-error wording did not explain the partial saved work.

The natural continuation, message `d97ff2ca-3505-4c66-9520-dff9993eda1c`,
completed as run `3c7d5da0-7f4e-43ba-9193-290316b3af8f`. It read and reused
the existing spreadsheet, recovered from two tool errors, and saved decision
note `7ecff368-655d-40e9-abe2-e70c94ec765c`. There was no second sheet-create
call. Both returned links opened. The note has five comparison rows, three
open decisions and source links. This is new-turn recovery from saved artifacts,
not automatic crash continuation.

The UI Excel export downloaded a 9,621-byte workbook with Cost model, Open
decisions and Sources tabs. Read-only XML inspection confirms numeric B2=6,
monthly formulas `$B$2*C8` and `$B$2*C12`, annual formulas `D8*12` and
`D12*12`, and matching cached totals 150/1800 and 390/4680. All seven plan
rows retain formulas. This proves export preservation, not native Excel
recalculation. The agent's tool receipts show its six/eight/six input exercise.
The rendered spreadsheet had clipped labels and notes. Readability correction
`9dc04be0-28d6-424f-b188-afcea6c3abab` initially showed an unconfirmed send;
the existing same-message retry delivered it and started run
`012590d5-d194-4509-a4aa-3cf08ab415ca`. It made 22 structure and 11 format
calls, then exhausted its shared execution allowance before verification or
preference persistence. Reopening showed worse clipping: the model used column
sizes 12, 34, 44 and 62 as if they were Excel character widths, while the tool
applies pixels. Root clarified the existing size parameter's pixel unit and
span support; no tool behavior changed. This is a failed correction, awaiting
deployment and a new ordinary-prompt retest.

The Advanced Working context option was changed to Agent managed for Market
Scout and the UI confirmed All changes saved. Continuation message
`5243e771-213b-466c-a950-934469fcb738` then failed as run
`ff3cbf01-5fab-41a7-af73-3a85321bd90a`, before tools, with `Duplicate block
id or inconsistent context scope`. The Standard value correctly inherits the
existing work root's frozen settings. Production metadata shows eight new group
IDs collide with carried parent blocks; this is not a saved-setting hydration
failure. Sol is testing a physical-context namespace repair while retaining
inherited IDs, protected assignments and the original root budget. No successful
continuation is claimed from this attempt.

A separate preference request in conversation
`cd32f18f-7afd-4845-becf-dbd285c15583` completed as
`fc139748-358f-4323-a809-c3c1b96c071d` with Agent-managed context. It saved
Thought `b628baa9-0ce9-438c-8bd1-11c5a10459d8`, user audience within the selected
FullSend team: five comparison rows, three decisions, readable sheets and
preserved uncertainty. The Memories page nevertheless reports the memory
service disconnected and its agent switch off, and does not expose this local
Thought. The visibility/review requirement remains open.

Fresh conversation `0a5493d8-c53c-41cf-98a3-66afa8b09a6f` asked for a fictional
coffee-supplier meeting comparison without restating that preference. Run
`9aef5ce1-aefe-4aea-8480-2c18065b57ab` completed with Agent-managed context
and no tools, but supplied four decisions. There were no recall rows for the
saved Thought. It also misstated the per-person difference between GBP90 and
GBP110 for 18 people as GBP2.61 (correct: about GBP1.11), and contradicted itself
about which quotes were complete. This fails spontaneous cross-conversation
preference application and factual consistency. Natural correction `2f3e1679-84be-44e2-81e0-41ed7b9a93c1` then completed as
`3f2451df-5021-45d5-b2a8-72a46b283517`: five catalogue calls and two successful
`memory_search` calls. Two recall rows reference the exact saved Thought. The
agent recovered the five-row/three-decision limit and uncertainty caveat without
the correction restating them, corrected the difference to GBP1.11 and supplied
three decisions. Explicit cross-conversation retrieval and correction pass;
spontaneous application and a usable memory-review surface remain open.

Reminder testing also identified an existing local-mode isolation gap:
`Team.projectId` is not unique, local `createTeamForUser` can bind two teams
to one project, and the legacy project anchor admits it for both. UOA-bound
creation creates its own project and does not use this path. The reminder
regression covers distinct-project teams; it cannot establish isolation for
the shared-project topology. A proper team-model repair remains outstanding.

### Earlier parallel repair and app checks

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
connected data. The [app evidence](../fullsend-apps-evidence-2026-10-07.md) records
exact threads and limits. User-supplied HubSpot access is strictly read-only;
Sentry is also being tested read-only. Linear's existing token was rejected by
the provider but misreported as an unreachable server. Two independent Sol
tranches now address typed authentication recovery and owner-scoped private
conversation access. Luna continues unchanged read-only business prompts.
DeepWater was deferred at this earlier checkpoint; the checklist records the
later narrowly reopened test and progress-card requirement.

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
behavior. Final lint/typecheck passed all 38 tasks on Minis. Integrated CI
verification and production acceptance remain pending.

Further historical CI failures exposed two distinct fixture assumptions. The
shared Unicode filename fix now supplies both ASCII and RFC 5987 filename
parameters. `0f4678019` updates two literal header expectations in the existing
artifact-download test and includes that suite in the existing API document
recovery gate. All 14 tests and 36 Turbo tasks passed on Minis, preserving
private access, source content and missing-byte assertions. This is shared
attachment regression coverage; no live DeepWater research or deferred feature
branch was resumed.

The crash-resume fixture could reclaim immediately while its post-tool provider
response still held root capacity. A controlled real HTTP response barrier at
`3966b50ed` reproduced both failures; the revised fixture at `9c7dba96d` asserts
the actual queue retry, no new dispatch or ledger change while held, observed
response settlement, same-root continuation and no repeated first inference or
spawned tool. A lost-response case retains unknown liability and refuses new
inference. All 18 focused crash/checkpoint/root-tool database cases passed with
zero skips on Minis; 96 worker build/lint/typecheck tasks also passed at that
revision. The final `c5a51e039` fixture cleanup additionally removes only its
own completion-followup jobs by exact source thread. Runtime accounting and
provider history logic are unchanged by these fixture corrections; final
cleanup passed the same 18 database cases and 96 static/build tasks at exact
`c5a51e039`; integrated CI remains separate. The older API access failure at `9245ca0e9` predates the
already integrated `f89ee5b20` repair and is not a fresh regression.

Integrated CI at `9cf1d41c3` passed 2,097 of 2,099 worker unit cases with zero
skips. The two failures compared prompts built milliseconds apart without
pinning `now`; the new exact preparation clock correctly differed. The
test-only repair at `275c0e468` passes the same fixed time to both builds and
adds the existing reply-delivery suite to the focused model-discovery gate.
Every delivery, provenance and history assertion remains, including the Czech
and informal English requests. Runtime prompts are unchanged by this repair;
the focused and full worker reruns and final integrated CI are still required.

Independent review of `0bc782493` found no additional high-severity cross-change
issue. It identified a remaining custom-app case: an endpoint declared with no
authentication can produce an upstream 401 and generic “Nothing was saved” copy,
even after connection health changes. The tested Sentry entry uses OAuth, so
this does not demonstrate or block that specific recovery path. Keep the custom
authentication discovery case open alongside conversation reminder cancellation.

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
