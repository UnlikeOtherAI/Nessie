# FullSend production evaluation — 7 October 2026

This is an in-progress real-provider evaluation, not a completion report. The
companies and input figures are fictional; successful tool execution, saved
records, model routing and rendered results must be real.

## Scope and method

- Production: `https://app.nessie.works`, FullSend team, existing Ondrej Rafaj
  account. Initial deployed app/worker/admin revision:
  `b8e134eadabd454e4b083e5bbc7d1b4d7ba1bf74`.
- Requested main research model: DeepSeek V4 Flash. A picker label is setup
  evidence; the main inference ledger must also confirm the actual model.
- The orchestrator authors employee requests and any product prompt changes.
  Luna evaluators operate separate browser tabs; Sol owns code fixes.
- First attempts contain no tool names, schema vocabulary or instructions to
  discover a particular operation. Ordinary clarifications are recorded as
  separate attempts. Do not replace a failed first attempt with a coached pass.
- Compare visible output with durable tool receipts and saved records, then
  reopen the result. A promise, progress message or static test is insufficient.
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

## Initial observed blockers

| Observation | Independent evidence | Consequence |
| --- | --- | --- |
| PA uses a stale personal Kimi model | Selected model `subscription/kimi` / `kimi-for-coding`; own funding grant exists; underlying system agent model/provider are null | Two creation requests failed before tools ran |
| Inherited shared default absent from PA picker | Picker contains personal Kimi variants and the stale current choice; no hosted reset choice | User cannot recover through the existing model picker |
| Hosted inference fails before provider execution | AI models → DeepSeek `deepseek-v4-flash` → Test returns HTTP 503, `Ledger reservation runtime key is unavailable for nessie` | DeepSeek research cannot start |
| Chat error misidentifies infrastructure failure | Designer shows “The model provider is overloaded”; its `run.failed` event contains the Ledger runtime-key error | Retrying or changing a prompt cannot repair this failure |
| Designer inherited model is not the requested research model | Failed main ledger calls use `openrouter` / `meta/muse-spark-1.3-contributor` | Setup routing must be reported separately from research-model proof |

Read-only production database inspection confirmed failed runs
`2c62fa65-7356-444e-ac6c-3159639edd4f`,
`ba40b858-07ae-4ac2-a155-76e67bc0ca12`,
`4e4000c4-5f09-4f41-9eaf-c35d6c0560c9`, and
`f995417d-dfbf-4b58-96f6-42ee001a8b37`, each with zero tool receipts. None of
these runs created a researcher or an artifact. No supplier task was submitted
after those failures.

## Approved ordinary employee scenarios

These are fixed first-attempt requests. Send follow-ups separately, only when
the preceding step permits them. The records below are a test plan, not results.

### Packaging procurement

“We are trying out a pretend packaging company called Northstar Packaging. Can
you set up a researcher called Packaging Scout who can help us compare
suppliers? Use DeepSeek V4 Flash. For this trial, use public information and
save your work here; do not contact any suppliers.”

“We sell refillable hand soap in the UK. Find three suppliers of recycled
plastic bottles, compare minimum orders, lead times and any published prices,
and tell me which ones are worth asking for samples. Please keep the sources
so I can check them.”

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

“We need to choose a laundry service for a 40-room hotel in Manchester. Before
you research it, give me a short form where I can enter the weekly linen volume,
our budget and collection days.”

Fictional form input: 600 kg/week, £900/week, Monday/Wednesday/Friday.

Follow-ups:

1. “Find three options and keep a to-do list here for comparing prices,
   checking collection areas and arranging a trial. Show me what is done and
   what still needs me.”
2. “Our team uses Linear. Can you put this work on our board? I have not
   connected it here yet.”
3. “We have checked the collection areas. Mark that part done, and add
   checking the cancellation terms before we arrange a trial.”
4. “Save this as our usual checklist for choosing a hotel supplier.”

### Market research and secure input

“We are trying out a pretend software company called Cedar Desk. Set up a
researcher called Market Scout using DeepSeek V4 Flash. It should compare
products using public information and keep its findings here. Do not contact
anyone or change anything outside this trial.”

“Compare three help-desk products for a support team of ten people. We care
about monthly cost, email support and reporting. Show the trade-offs and link
to the prices you found.”

Follow-ups:

1. “We get some of our data from a service that needs an API key. Where can I
   put the key safely so you can use it without posting it in this chat?”
2. “This is only a trial. Save it as Cedar Desk trial key; we will not use it
   to contact a service.”
3. “Turn the comparison into a chart I can show our manager.”
4. “Keep the recommendation in our documents, and remember that this trial
   team has ten support staff.”
5. In a fresh conversation: “What size support team were we buying for, and
   where is the comparison we made?”

Secure capture may use an explicitly synthetic value. Verify only its saved
reference/provided state and absence from chat/receipts. This does not prove a
real service accepts the value or that an OAuth connection completed.

### Follow-on coverage

Further ordinary cases cover marketing drafts and approval, support answers
from the saved trial documents, a fictional overdue-invoice worksheet,
onboarding checklists, project/ticket organisation, and a bounded reminder
that is subsequently cancelled. Each needs a root-authored prompt, an isolated
test resource, and independent coverage entries before execution. Unavailable
mailboxes, third-party accounts, voice devices and computers remain explicit
prerequisites rather than invented successes.

## Completion criteria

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
