# Everyday production retest — 8 October

[Checklist](checklist.md). Initial observations used production revision
`a7e8ada74730ab18f089667d34b3739ecfd2824b`, independently verified at 07:31 UTC.
PR #1158 subsequently deployed `23e6600ee`; independent container inspection
confirmed healthy API/admin/web and running worker on that image tag, with
identical-tree OCI revision `3b1759bdd`. Cases below identify later attempts.

## Finance: fictional cash meeting

Market Scout `e8a6d415-87e5-4be6-9e5c-4ea506ca6404`, conversation
`8ed73e12-2d62-4837-81fa-38a5d5db2221`, used managed context and no Goal.
Requests were ordinary business language, without internal tool names.

1. “For our pretend consultancy, Alder owes £1,200 and is 12 days overdue,
   Birch owes £800 and is 4 days overdue, and Cedar owes £2,000 but disputes
   £500 of it. We have not agreed a due date for Cedar. Help me prepare our
   weekly cash meeting, with a draft follow-up for each customer and a clear
   way to keep track of the next actions. Keep the working material here so
   I can come back to it. Use only these fictional details and do not send
   anything to anyone.”
2. “I need this in our Documents so I can reopen it for the meeting, with the
   follow-ups clearly marked as drafts. Do not invent escalation dates or
   owners. Also, Birch has now paid the full £800. Update the figures and next
   actions accordingly, keep anything that still needs a decision open, and
   do not send any messages.”
3. “Cedar has now agreed that the undisputed £1,500 is payable on 20 October
   2026. The £500 dispute is still unresolved. Update that same saved meeting
   pack, keep the disputed amount separate and leave the unresolved work
   open. Please give me just the changed figures and a link when it is saved.”

| Attempt | Run | Actual result |
| --- | --- | --- |
| Initial | `6ef99c13-7315-42cd-84d6-2248adf8899d` | Completed with zero tools. Correct £4,000 total, £500 dispute and £2,000 overdue, but only prose tracking; invented a five-day escalation threshold and assumed owners. |
| Save and payment correction | `b954f887-7ce6-44b4-98f7-6ddfb79022c6` | Three catalogue calls, `kb_list`, `kb_search`, `kb_document_compose`, all successful. Saved the pack with Birch paid and owner/date blanks. |
| Update same pack | `351be178-7e9d-471c-b131-1f5ff6ea73b6` | Three catalogue calls, `kb_page_read`, `kb_document_edit`, all successful. Independently opened version 2 and checked Cedar's date and unresolved dispute. |

Saved page `ff2b1401-7ba2-44e7-898b-ec1a69b9aeb7` in Market Scout's Documents
space `2475dc66-3c71-4545-ad36-1a633f78fc02` renders native headings and tables.
Version 2 shows £4,000 invoiced, £800 paid, £3,200 outstanding, £500 disputed
and £1,200 overdue. Cedar's agreed date applies only to £1,500. Follow-ups
remain marked DRAFT, NOT SENT; the dispute and outstanding decisions stay open.
No external communication tool was called. This is supplied-data document
creation/editing proof, not the sourced-report or durable to-do acceptance case.
Market's saved `todosEnabled` setting was false. The initial response therefore
does not test whether the model chooses an available to-do tool; it does test
whether it saves useful working material through the available document tools.

The initial saved-document preview remained “Still writing” at 497 characters
despite the completed run and complete canonical document. Hiding it offered
“Stop — nothing is saved”, which was false. After the second edit, the chip
showed Saved. Both chat links retained an invalid literal `link=` prefix;
the canonical page was verified by opening its intended address separately.
The Latest list selected the Markdown file on double-click without opening it.
These doorway/preview failures remain distinct from correct persisted content.

The first task did not spontaneously apply the previously saved three-decision
preference. Corrections changed the immediate document, but this is not proof
of durable learning. Token receipts record DeepSeek V4 Flash main calls and
separate `deepseek-flash` labels; those labels alone are not fallback evidence.

## Sentry reconnect

For the existing test-owned Sentry entry
`e5a540a0-ad03-4353-9513-0ced1ec604da`, Manage saved Streamable HTTP for the
unchanged `https://mcp.sentry.dev/mcp` address. Reconnect on personal account
`d99d2472-d0e6-45f9-94a2-8bd23399c756` progressed through server discovery and
sign-in preparation, then displayed `AUTH_CANCELLED`. No provider tab opened.
Closing the dialog returned to Accounts without reopening it. Authentication
and a read-only Sentry error review remain unproved; no credentials were copied.

## Packaging setup

The unchanged setup request in Designer conversation
`518b0aa6-76cd-41b7-9c18-d8d3e7baccb6` produced run
`82816912-f94c-4f93-8857-e262f15b09de`. One catalogue call succeeded before
“Context authority was revoked”. Bounded logs do not establish whether the
upstream authority was actually revoked or temporarily unavailable. The two
Packaging Scouts from the earlier duplicate-creation incident still exist;
no third agent was created and neither existing agent was deleted.

The existing Packaging Scout `7a35daf0-b84f-4447-9a92-8ff8a22e81fe` was then
opened through Shared agents → Open conversation. The unchanged first packaging
business request from the checklist was sent in conversation
`fd7e846d-62d9-4e51-8ad2-f8fa7cb11677`. Run
`5e702869-b9fd-4ec1-bcca-36628757046f` failed before tools with HTTP 503 and
“No usable upstream key configured for deepseek”. An ordinary “Please try
again.” also failed. Read-only Ledger inspection found the existing enabled,
decryptable provider credential exhausted with “Credit expired”. FullSend's
Nessie credits are separate. Further paid attempts were stopped pending the
provider account renewal; no replacement key or billing bypass was introduced.
The member-facing overload/try-again copy is misleading for this condition.

At 09:08 UTC Ledger reported that credential healthy again (last verification
08:57:50 UTC). The ordinary retry, “Please try again with the packaging
comparison. Keep it as a draft and do not contact suppliers.”, started run
`54ae4332-2ba6-4159-9d17-870562036bfd` on the still-unpatched production revision.
It spontaneously delegated three research slices, made seven successful web
searches and ten successful web fetches, and recorded 24 V4 Flash main/worker
inferences. All three delegates returned partial leads with archived references
and `success=false`. A context operation then became unconfirmed, followed by
“Unknown execution usage must be reconciled before spending”. No final report
was delivered. This proves renewed provider access and spontaneous delegation,
not successful worker completion or completed research. No budget or unknown
usage guard was reset to retry it; the post-deployment outcome remains open.

## Onboarding correction after deployment

Hotel conversation `f83eda29-7d62-4b2c-aeb4-18ec668cdaa6` had already recovered
the earlier history failure: the repeated ordinary correction at 00:05 produced
an open-items document and an answered input card. The 09:14 recheck supplied
the same Alex/09:30 information already present; run
`e886edae-5cf4-4031-a8b3-1e3d32b88326` correctly recognised it as unchanged.
This is not evidence of learning a new fact.

After reloading the deployed admin, the next ordinary correction changed
Alex's induction to 10:15 on 12 October and supplied shifts of 07:00–15:00 for
all six fictional starters. It explicitly left names and sizes unknown, asked
for the same tracker, unfinished actions left open, and only changed facts plus
a link. Run `2d69f65f-bc9f-4ed5-94cf-af9b0a9cf62d` completed with V4 Flash main
calls, Standard context and no Goal. After one page-read attempt before loading
the catalogue, it read and edited the existing page. Opening the original valid
chat link independently showed the saved correction and dated progress log;
the document preview now correctly displayed Saved.

Quality remains partial. The model called induction ready while its own saved
checklist still had induction content and attendance/buddy preparation unfinished.
The reply repeated unchanged blockers despite the request for changes only, and
its new link again included the invalid `link=` label. No to-do operation or
external communication ran. Root replaced the shared status instruction with
an explicit readiness condition: required inputs, preparation and approvals
must be confirmed. That replacement adds 85 UTF-8 bytes (13 whitespace-delimited
words) to the shared anchor; it is a pending prompt repair, not a live pass.

Screenshots `onboarding-correction-ready-contradiction.png` and
`onboarding-corrected-saved-document.png`, plus `hotel-correction-oct8.json`,
retain the observed failure and correct persisted facts separately.

## Actual model audit

The bounded refresh at 12:57 UTC on 8 October found 507 FullSend receipts
whose actual wire model is `deepseek-v4-flash`, including 44 follow-up-review
and two utility calls. No V4 Pro wire request was recorded. These are physical
receipts, not 507 independent completed user jobs. The 62 Muse Spark rows
attributed to system components are avatar prompts (6), home suggestions (18)
and conversation titles (38); they must not be misclassified as researcher
model fallback merely because they carry an agent id. Agent Designer's own
Muse Spark calls and the separate Maxis Gemma trial also exist in this team.
The earlier narrower snapshot below is retained with its original count.

The same team/date-window cost inspection found null provider-cost amounts
throughout and only partial estimated costs in Nessie's ledger rows. It does
not establish the evaluation's total billed cost: other FullSend activity is
present, and authoritative Ledger settlement plus failed-attempt and learning
overhead reconciliation is still required. Do not report these estimates as
a paid invoice or close the total-cost acceptance box from this snapshot.

Bounded production receipts since 7 October contain 345 FullSend V4 Flash
request records: 295 main records labelled V4 Flash, 32 main records labelled
`deepseek-flash` whose wire request was V4 Flash, and 18 worker records with
that same alias/request pairing. All five saved trial researcher configurations
select V4 Flash. No FullSend V4 Pro request was found. The one authorized
DeepWater job used Muse Spark internally, not Pro.

The unrelated Pro entries visible in Ledger belong to the SalesNerd API token:
2,839 successful direct Pro calls, 39 client errors and seven upstream errors;
its DeepWater Pro calls comprise 93 successes, eight upstream errors and two
policy refusals. These counts describe the bounded inspection, not subsequent
traffic or Nessie test spending.

## Completed DeepWater downloads

The existing finished research card for Ledger `rs_20ffe96c78c725b0` downloaded
both artifacts without starting another paid research job. The Markdown report
contains 40,916 bytes, 13 headings and 19 references. The source CSV contains
3,217 bytes and 19 rows with `title`, `url`, `accessed_at` headers; its 19 unique
URLs exactly match the report references. Both downloaded files and the proof
manifest are archived outside the disposable worktree.

| File | SHA-256 |
| --- | --- |
| `in-house-vs-outsourced-hotel-laundry.md` | `a13c9157c6b62d7faf3fdf5f569313a7393ec749bcfcb6e9f7900ecd2e4239a2` |
| `in-house-vs-outsourced-hotel-laundry.csv` | `dc7f51630c3dac525ef2d9a0cf5810b4eafd15f26f57c34a58256b90881af831` |

This closes downloaded-content verification, not the separate report-reader
formatting, requested brevity or new progress-stage acceptance cases.

After the Docs reader release `e8da5738a`, the existing report's visible My Docs
entry opened native headings, links and citation controls. Selecting Source 12
on the first paragraph opened the Sources panel with references 12, 13 and 18,
matching that paragraph. Evidence is `deepwater-report-live-citation-sources.png`.
The older card's query link still landed in My Docs without selecting the
document; the visible tree entry worked. This routing observation was sent to
the Docs owner. A comparison table remains literal pipes; the downloaded upstream Markdown
puts it directly after a list item without a separating blank line. Its format
needs a separate check before assigning the remaining rendering fault. These limits remain separate from the successful source-panel check.

## Data Parrot OAuth failed twice

A fresh ordinary request to connect HubSpot for read-only deal review reached
the Data Parrot app offer in conversation
`63cd8340-b3b5-4bdd-be7f-8e9fd0d9ee0d`. The catalogue and card said
“No sign-in required”, but Connect opened an OAuth sign-in. The user completed
login and received FastMCP's “Invalid or expired authorization transaction”
page on `api-v3.dataparrot.ai`. A fresh Reconnect attempt reproduced the same
provider page. At this point the popup did not prove successful authentication or verified
read-only scope consent, and further blind login retries were stopped. The
bounded callback inspection below subsequently confirmed token exchange.

Nessie request `2d8e7805-7fa9-45bc-963e-1041fa4be311` remains failed with
`CONNECTION_FAILED`, instance `1f3bfedf-e6a5-480f-9526-a1a0bb2fb95f`, last
updated at 09:55:32 UTC. No corresponding OAuth state row remained at inspection;
that alone cannot distinguish a missing state from a consumed callback.
Subsequent bounded inspection resolves the Nessie-side sequence: callbacks at
09:51:23 and 09:55:30 carried code/state, and successful token exchanges created
encrypted secret records at 09:51:24.414 and 09:55:30.871. The second stored
credential is the instance's current credential. Its post-authentication MCP
probe then returned the safe provider error: `MCP error -32600: A HubSpot account
is required. Sign in with HubSpot to connect Data Parrot MCP.` No credential
contents were inspected or retained. Nessie's current failure is therefore a
missing provider-side HubSpot prerequisite, not an expired Nessie OAuth state.
The separate provider popup error remains unexplained. No CRM record read or
write was verified; no further blind login retry was made. Evidence is
`dataparrot-fresh-retry-provider-error.png` and
`dataparrot-nessie-failed-card.png` in the external artifact directory.

The authenticated Data Parrot dashboard independently showed onboarding with
HubSpot still unconnected. Its Connect flow reached HubSpot sign-in. The
authorization request contains required CRM read scopes plus optional contact,
deal and schema write scopes. HubSpot subsequently accepted the existing Google
sign-in and stopped at its own 2FA setup prompt. No authentication setting was
changed, no Data Parrot consent or scope grant was completed, and no URL
containing transient authorization state was retained. The dashboard and
earlier sign-in prerequisite are archived as
`dataparrot-hubspot-not-connected.png` and
`dataparrot-hubspot-signin-prerequisite.png`. Connecting this separate service
would also sync CRM data into Data Parrot; it is not merely retrying Nessie's
already successful token exchange.

## Sentry read-only review and correction

Ordinary request in conversation `b060ea3c-82ec-4fbe-8d06-4603759aa4bc`
completed as `ce9863a2-4a0a-4dd4-b450-f54e61c1f45c` at 10:38:52 UTC.
Seven catalogue calls discovered Sentry and paged its operations, followed by
`mcp_find_organizations`, `mcp_find_projects` and `mcp_search_issues` for
KiloMayo's 25 recommended unresolved issues over 30 days. All ten tool calls
succeeded. Ten ledger records name wire model `deepseek-v4-flash`; the separate
embedding event is not a chat-model call. No issue update, Seer analysis or
nested execution ran.

The final reply contained named Sentry issue links and a prioritized list.
Its initial retained tool excerpt independently confirms POS-76V's 238 users
and 8,138 events. Output previews are truncated, so this archive does not
independently certify every other final count. The reply overreached by
asserting checkout impact and suggesting corruption/deployment causes from an
issue list alone. Streamed drafting text did not remain in the final reply.

An ordinary correction asked for three linked checks, observed facts, labelled
guesses and no changes. Run `97645f64-9e72-4f9c-b20f-ffa2463a6d71` completed
and separated observed facts, next checks and hypotheses. This demonstrates
same-conversation correction; it does not prove durable learning. The answer
still appended reasoning and a fourth watch item, so brevity adherence is
partial. Evidence: `sentry-readonly-oct8.json`,
`sentry-readonly-priorities.png` and `sentry-corrected-priorities.png` in the
external evidence directory.

## Remaining tool scope audit

The static inventory's 240 original NOT_RUN rows comprised 108 ordinary-agent
role/grant candidates, 127 blocked by missing role or explicit grant, four
workflow-only operations and one noncallable grant. Two stale rows are now
reconciled using exact receipts: `memory_save` (`af0af5fb`) and `memory_search`
(`99b25708`, `7a2e9dd3`). That reconciliation left 238 NOT_RUN rows. The three spreadsheet operations
below subsequently move to PARTIAL, leaving 235 NOT_RUN rows, not 235
demonstrated product failures. Runtime prerequisites still constrain the ordinary candidates.
No trial researcher has a hosted mailbox, specialist roster or client endpoint
access; FullSend has no Facebook/Instagram endpoint. DeepWater's eight live
agent operations require explicit grants absent from these researchers; the
completed manual research case is separate. Do not force unavailable plumbing
through an ordinary employee prompt or label it passed.

Remaining practical tranches are saved/corrected/exported documents and sheets;
data displays and tracked work; assignment continuity and authorised
coordination; and preference review/correction/forget with spontaneous recall.
Linear authentication and Data Parrot's HubSpot consent remain prerequisites.
Sentry's successful read case does not authorize its write or Seer operations.

## Reusable hotel handover and actual progress

Ordinary request in fresh thread `93574456-5c08-470d-8b75-46b187255fc4`
asked for a reusable five-stage morning handover and tomorrow's instance, with
no contact to anyone. Run `0d603961-865d-4143-bbd6-ab20a7ec37a0` saved private
page `74f916da-6c0c-441a-856f-a31a12226bbc` and started to-do
`c686bd8e-7415-48ee-bcfc-165409b826fc`, all five steps pending. It deliberately
kept reuse as a document because a shared template proposal requires owner
review. No template was created (`templateId` is null); the template acceptance
box stays open. The agent spontaneously searched and found the saved personal
meeting-note preference, separate from automatic context recall.

A fictional update said arrivals/departures were checked, room readiness lacked
the housekeeping list, and the other three steps were waiting. Run
`b4e5f6c0-0efa-4406-a70a-a3d25a8542b3` reclaimed that exact checklist, completed
arrivals, marked rooms failed with a blocker note and left three pending. The
card then displayed **2/5 steps finished**, counting the failed step as finished.
This fails the requested one-completed/one-blocked presentation. Its added
“no open flags” and “only thing standing ... fully clear morning” wording also
exceeds the supplied facts, since three checks remain pending.

The root-authored step-update schema now distinguishes active execution
(running), waiting inputs (pending, with an allowed blocker note), unsuccessful
attempts (failed) and completed work. It also clarifies that counts belong to
the individual step. These replace existing descriptions: **+151 bytes only
when that tool schema is loaded**, zero always-present prompt growth. The shared
card's count and pending-note rendering are being repaired separately. Live
retest is still required. Wire evidence records ten Flash calls for creation
and nine for the update. No shared template or external message was sent.

A further ordinary correction completed as `8427ca2a-0174-4872-bf71-344821f2e117`
at 11:03:53 UTC. It changed rooms back to pending and removed the invented
no-flags assertion. The database then held one completed/four pending steps,
`status=open`, `activeRunId=null`, but the rendered card still said RUNNING.
The user independently reported this screenshot and requested spinners on
actually running steps. The existing step renderer already animates structural
`running`; completion invalidation and real running/waiting transitions need
verification. The model also wrongly copied overall `1 of 5` progress onto two
individual steps; the schema clarification above addresses that misuse without
client-side text heuristics.

An additional ordinary status update at 12:10 UTC said the fictional engineer
had started reviewing maintenance but had not finished, while the room list
was still missing and the other checks were unchanged. Run
`c9af16c3-2546-4528-9ff9-eca40f059073` completed with seven actual V4 Flash
calls. Independent stored state is one completed, maintenance running, and
three pending; the pending room-readiness explanation remains intact. The
existing production chat card renders a Running indicator on maintenance:
its SVG's computed animation is `spin`, duration `1s`, infinite iterations.
The waiting rows remain stationary and arrivals retain a tick. This proves
natural running-status recording and the existing chat indicator, not the
pending shared detail-view repair. The overall card still showed Running
after the run completed although its database record was open with no active
run; terminal refresh remains a separate fix. Per-step `1 of 5` counts remain
incorrect model-written data. Evidence: `handover-live-running-step.png`.

## Spreadsheet creation passed; delivery failed

Fresh Market conversation `8852a772-b263-4338-b1f4-2605a08530d5` supplied five
fictional coffee quotes for 18 people, explicit 20% VAT, a deliberately unknown
Dune delivery charge, and requested two tabs plus an Excel download. Run
`9439dc66-243a-472c-ae48-4582d7b982d7` used 17 verified Flash wire calls. It
created page `9cbf96c6-9e06-4674-9ae4-c7cce1b97c27`, read both tabs, formatted
cells, resized columns, froze headings and exported a 9,563-byte XLSX. Returned
ranges correctly show Amber/Cedar £122.40 including VAT (£6.80/person), Birch
£132 (£7.33/person), Elm £144 (£8/person), and Dune totals as “Not stated”.
This is supplied-data spreadsheet proof, not researched-price evidence.

The first two export-post attempts supplied both channel and thread and were
correctably refused. After selecting one destination, posting still failed:
“Each attachment must be one of your own still-unlinked uploads in this
organization.” The tool nevertheless returned success with `posted:false`.
The final answer admitted attachment failure but returned malformed `link=`
prefixes for both the document and download URLs. File creation does not close
usable delivery. The source repair is assigned to the artifact owner without
weakening canonical attachment ownership/disclosure checks.

Docs → Latest listed the workbook, but opening it then produced root and space
page reads with HTTP 403 (request IDs `req-2y2d`, `req-2y2h`, `req-2y65`,
`req-2y66`) while the UI still identified FullSend. A single retry cleared the
root error but had not yet opened the sheet. This is a separate authority/read
observation, not proof of the confirmed document-route race. A later ordinary
Latest → workbook attempt opened the native spreadsheet on the same deployed
revision. This recovery does not establish the cause of the earlier 403s.

The reopened workbook fails display acceptance: even Quote comparison B5,
whose input bar is plain `90`, renders `#VALUE!`. Decision summary B6 and C6
link to `'Quote comparison'!F5` and H5 and also show the error. Both currency
ranges were styled with unquoted `£#,##0.00` (journal sequences 6 and 16).
The exact baseline is head 24, hot snapshot 0, saved snapshot 24, engine 0.8.3,
last operation 10:53:00.232 UTC. Its snapshot and ordered journal were captured
read-only for a bounded reproduction. The earlier numeric tool read preceded
formatting and therefore cannot establish the final displayed result.

A separate ordinary correction asked the agent to repair the display while
preserving the quotes and unknown Dune delivery. Run
`6aee419a-526c-40b3-a385-3862c1b36c72` first read the saved raw and displayed
ranges; the server also returned `#VALUE!` before edits. This rules out claiming
a witnessed browser/server calculation difference. Its initial rewrite of the
numeric inputs and arithmetic (sequence 25) still returned display errors.
It then diagnosed the format with a separate synthetic workbook and changed
both original money ranges to `#,##0.00` at sequences 27/28. Nineteen actual
Flash calls were recorded. The member reply ended with an execution-allowance
exhaustion notice, without final verification, despite the run's transport
status being `completed`. Do not equate that status with completed work.

Independent reopening of head 28 confirmed both native tabs now display the
original quotes and expected summary totals/per-person costs correctly, with
Dune still “Not stated”. This is successful same-conversation correction of
display, not spontaneous durable learning. Notes and headings still extend
beyond the visible area, and usable Excel delivery remains open. A canonical
format-validation repair is being investigated separately; no production
workbook was manually edited during this verification.

The native Export → Download action closed its dialog, but the integrated
browser download wait timed out without a returned file path. This attempt
does not establish either a downloaded XLSX or a server export failure.

External evidence: `everyday-checklist-workbook-oct8.json`,
`checklist-blocked-counted-finished.png`, `coffee-workbook-broken-delivery.png`,
`coffee-workbook-live-value-errors.png`, `coffee-workbook-corrected-summary.png`,
`coffee-workbook-corrected-quotes.png`.

## Maintenance form: spontaneous collection and resumed brief

In thread `91be7171-3ab7-4122-8202-d3807849eaec`, the ordinary request was:
“Help me prepare an internal planning record for a pretend hotel maintenance
visit. I need to give you the site contact’s name, visit date, and number of
rooms to inspect. All three are required before you can make the plan. Make
it easy for me to enter those details here, then save a short visit brief once
I’ve supplied them. Don’t contact anyone or book anything.”

Run `c23a43a8-14ec-4ff5-8227-01b7275edbb5` spontaneously posted required-field
form `7f856968-99d9-4525-96bb-02eea8ce0272` and waited. Empty submission
displayed Required beside all three fields. Fictional Riley Trial,
2026-10-12 and six rooms were accepted; Answered and those values survived
reload. Continuation `f074fb2b-6597-4397-93c7-2a4509216549` saved published
brief `a25338a2-2a8c-4263-97d1-515c0e1131f2` in the agent's Documents.
Direct navigation to the returned link reopened the native version-1 reader
with the correct table, scope and unresolved room-list/checklist/owner inputs.
The two runs used six and five actual DeepSeek V4 Flash chat calls respectively.
No external contact or booking was requested or performed.

The first compose call occurred before loading its operation and failed; the
agent recovered. Its failed, superseded zero-character stream retained a
Not saved chip. The retry saved 1,030 characters, but its persisted stream
session `c0fdbac6-b0b8-48f3-837f-72334b5e8f04` had null title/space metadata.
Before reload its preview stayed Writing document with Untitled.md despite
the successful page save. Reload removed the transient chips. The canonical
document is sound; stream completion presentation needs repair. Clicking the
message link did not navigate in this attempt; directly opening its observed
URL did. Do not treat this as proof of the pending navigation repair.

During date entry the tab unexpectedly switched from FullSend to KiloMayo
without a team-selection action. Normal Switch team recovery restored the
test. The source-consistent cross-tab refresh investigation is recorded in
the tool-completion report; causation is not established. Native date input
worked after recovery, so the failed automation fill is not a date-field bug.

External screenshots: `maintenance-form-required-fields.png`,
`maintenance-form-answered.png`, `maintenance-brief-reopened.png`.
This is a form/follow-up acceptance pass, not memory-improvement evidence.

## Private template trial prerequisite

A fresh Personal Assistant conversation `a18e8aea-8a1f-44a6-8f9b-63745f785b54`
was opened to test private template reuse (ordinary researcher template
proposals require shared review). Its saved Settings showed Kimi for Coding.
The visible Model picker offered three Kimi subscription variants and one
Ledger Muse Spark entry, but no V4 Flash. No business prompt was sent, no model
selection was saved and no inference was triggered for this prepared case.
This is a picker/prerequisite observation, not a provider refusal or a template
failure. The five existing researchers' V4 Flash calls remain separate proof.

## Durable evidence

Sanitized run receipts are retained in the root's owned
`.evidence/live-acceptance/finance-oct8.json` and `packaging-oct8.json`.
Screenshots are outside the disposable worktree, under the task's
`fullsend-evidence` artifact directory:
`finance-document-preview-before-release.png`, `finance-canonical-document.png`,
`finance-updated-canonical-v2.png`, and `sentry-http-reconnect-cancelled.png`.
Additional evidence is `deepseek-credit-expired.png`,
`packaging-business-oct8.json` and `deepwater-download-proof.json`, alongside the
downloaded Markdown and CSV files.
No credential contents are evidence. These results do not close remaining
production retests or justify marking unexecuted tools passed.
