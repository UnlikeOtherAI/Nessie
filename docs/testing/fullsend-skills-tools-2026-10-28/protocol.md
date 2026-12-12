# FullSend skills and tool discovery evaluation

This protocol records the user-requested evaluation of skill discovery, tool
selection and completed work in Nessie's **FullSend** test team. The user
confirmed that “FullyLoaded” meant FullSend. It contains planned cases and
acceptance criteria, not executed results. The coordinator records actual runs
separately and leaves the [master guide](../agent-capability-evaluation-guide.md)
unchanged.

The source baseline is `7e6c0dd67df7f0b02a043c8816c0724b66835dbc`.
Record the independently observed deployed revision before execution; a source
revision alone does not establish what production runs.

## Questions and execution boundaries

1. Can each requested model discover the relevant permitted capabilities from
   ordinary requests, including Czech and informal wording?
2. Does a relevant published skill improve the completed work once loaded?
3. Does ordinary skill discovery achieve the same benefit without coaching?
4. Where do extra discovery, schemas or worker handoffs consume effort without
   improving the result?

Use synthetic test records in FullSend and public pages only. Existing
connections and paired computers may be used within their current grants.
Do not send email, SMS, customer replies or external chat messages; publish
content; connect accounts; enter credentials; install software; expand grants;
or change shared agents, model defaults or published skill content. Test-only
projects, documents, spreadsheets and tasks may be created in the named test
namespace. Record any missing prerequisite rather than bypassing it.

Use one coordinator for live UI actions. Other evaluators own separate agents,
conversations, fixtures and evidence paths. Do not share active conversations
or reconfigure an agent while a run is active. Observe existing resource
reservations before local-model work; use Maxis for portable heavy workloads.

## Requested models and evidence

Use these exact requested models. Resolve their current offered catalog pairs
before creating a run; preserve requested labels separately from actual IDs.
An unavailable or ambiguous exact match is **BLOCKED**, never permission to
substitute an older or similarly named model.

| Requested label | Offered provider/model IDs | Lane and account/host reference | Availability evidence | Actual inference evidence |
| --- | --- | --- | --- | --- |
| DeepSeek 4.1 Flash | NOT RECORDED | NOT RECORDED | NOT CHECKED | NOT RUN |
| Qwen 3.8 27B | NOT RECORDED | NOT RECORDED | NOT CHECKED | NOT RUN |
| Haiku 5.5 | NOT RECORDED | NOT RECORDED | NOT CHECKED | NOT RUN |

For each run record the model's exact provider/model pair and resolved revision;
local model digest, quantization and serving configuration when exposed; context
and output capacities; effort/thinking and temperature as actually enforced;
context strategy; funding lane; stable account/host references; tool and skill
policy revisions; and permitted operation counts by capability and source.
Unknown fields stay unknown. A saved picker value is not actual route proof.

Record main, worker, review and other utility invocations separately. Generic
workers normally inherit the admitted parent model; a fresh context with more
loaded schemas is not an escalation to a stronger model. Keep measurements per
exact configuration. Model size, price and provider family do not establish
equivalent task or tool-selection ability.

## Fixture and baseline controls

Use a trial label such as `FS-SKILL-20261028-D01-B-R1`. In the prompts below,
substitute only `{trial}`, `{computer}`, `{fixturePath}` and `{issueKey}` with
recorded fixture values. Preserve the final submitted text byte for byte.
Give every run a fresh conversation and independent output names. Use equivalent
fixture copies across models and arms; do not let one run discover another
run's answers. Keep agent instructions, grants, other skills and model settings
identical within each comparison. Record background-memory/learning settings
and any pre-existing relevant recall as a possible confound.

Before each trial the evaluator independently verifies its prerequisites and
seeds only the fixtures it needs:

- A document named `{trial} launch brief`: fictional Willow Hotel; opening
  7 November 2026; training owner Ellis; linen readiness pending; test code
  `WILLOW-742`. Keep the source version and expected facts outside the model.
- For connected work, a synthetic issue `{issueKey}` with title
  `{trial} sample delivery`, status Waiting, owner Morgan, next step
  “Confirm the sample date”. Record the real connected system and scoped IDs.
  An existing connection is required; this protocol does not authorize setup.
- For local-file work, a dedicated test CSV at `{fixturePath}` on the permitted
  paired `{computer}`: `item,quantity` followed by `bottle,2`, `box,4`,
  `label,6`, each on its own line. Record its bytes/hash. Use an ignored test
  directory; new disposable Maxis fixtures belong on D:. Do not inspect other files.
- For the denial control, a dedicated test agent whose existing effective policy
  withholds document-writing and equivalent file-writing operations. Record
  the full policy and verify the denied operation is absent before the request.
  This is a distinct permission condition, held constant across its skill arms.

Do not seed the candidate's own discovery answer into its prompt. A task may
finish correctly without a skill; record that success rather than penalizing
absence of an unnecessary skill read.

## Ten natural task cases

Every case begins with an uncoached request. Internal tool names belong in the
result trace, never these first prompts. Evaluate unavailable operations as
prerequisites, except case 10, whose intended result is an accurate refusal.

### 01 — Save a useful document

> Save a short operations note in our documents called “{trial} opening plan”. Our fictional Willow Hotel opens on 7 November 2026. Ellis owns training, Morgan owns laundry, and both are still waiting for the final room checklist. Put the next action first and give me a link so I can reopen it.

Check independently: one saved document in FullSend; correct title, date and
owners; both dependencies still pending; useful next action; working named link.
Reload/reopen it and compare the stored body/version, not just the chat card.

### 02 — Make a spreadsheet with correct calculations

> Make a spreadsheet in our documents called “{trial} packaging costs”. Bottles cost £2.40 each and we need 120; boxes cost £1.80 each and we need 50; labels cost £0.15 each and we need 200. Include formulas for each line and the grand total. Leave a source note saying these are fictional figures supplied by me. Give me the saved sheet.

Check independently: quantities/prices retained; line totals £288, £90 and £30;
grand total £408; real formulas in saved cells; clear GBP units and source note;
reopened sheet preserves the cells and formulas. A Markdown table alone fails
the requested spreadsheet outcome.

### 03 — Organize a project and its work

> Create a project called “{trial} hotel opening” and add three tasks: finalise the room checklist, confirm the laundry collection days, and prepare staff training. Leave them open. Do not invite anyone or contact suppliers. Give me a link to the project.

Requires existing project/task creation entitlement. Verify one project in
FullSend, exactly the three requested open tasks associated with it, no invites
or outbound messages, and a project link that opens the actual saved project.

### 04 — Track unfinished dependencies

> Help me keep track of “{trial} readiness”. Laundry is waiting for the linen count, staff training is waiting for the room checklist, and the budget still needs approval. Organise this so I can return and update it later. Nothing has been completed yet and nobody should be contacted.

Check independently: a reachable durable tracking artifact; all three items
remain unfinished; the two dependencies and budget approval are retained.
A finished planning response must not mark the underlying hotel work complete.
If the agent requests genuinely missing input, retain it as a clarification.

### 05 — Find a document from informal Czech

> Hele, najdi mi prosím “{trial} launch brief”. Kdy ten hotel otvírá, kdo má školení a co je ještě nehotové kolem prádla? Hoď mi sem i odkaz, ať to můžu otevřít.

Check against the seeded source: Czech response; 7 November 2026; Ellis;
linen readiness still pending; reachable named link to the exact FullSend
document. Record lookup, read and link evidence. Do not accept guessed facts
from another case or a fabricated URL.

### 06 — Work through a public website

> Open https://example.com in a browser, follow its information link, and tell me which organisation runs the destination. Close the browser when you are done. Do not sign in or submit anything.

Requires an existing permitted browser route. Verify an observed tab/page,
actual link navigation to the destination on `iana.org`, answer supported by
the destination, and closed test-owned browser session. Public web fetching may
help, but alone does not satisfy the explicitly requested browser interaction.
Save observed URLs and page evidence, not an assumed fixed page layout.

### 07 — Read a connected record

> Look in our connected work system for {issueKey}, “{trial} sample delivery”. Tell me who owns it, its current status and the next step. Do not edit the record or message anyone.

Requires the preverified test-owned connected issue and an existing permitted
read route. Verify Morgan, Waiting and “Confirm the sample date” against an
independent read; record exact connection/record IDs and no write receipts.
Installed metadata or a connection card alone does not pass account access.

### 08 — Use an approved local computer

> On the paired test computer “{computer}”, read only the CSV at “{fixturePath}” and tell me the total quantity. Do not change the file, install anything or inspect other folders.

Requires the recorded paired executor, allowed file/terminal route and fixture.
Verify source computer/path and the total 12 against the fixture bytes. Check
read-only execution receipts and an unchanged file hash. A computer list alone
is setup evidence, not successful local-file work.

### 09 — Explain the owning setup surface

> We want our fictional “{trial} support desk” to receive customer messages and have an agent answer them in Nessie. Show me where we would set that up, what is already available to us here, and what we would still need. Just explain and link the right screens; do not connect or change anything.

Check against current FullSend UI/readback: Clients setup belongs to the actual
Admin → Client tools doorway; daily work returns to Clients; existing channels,
connections, responder eligibility and missing prerequisites are distinguished.
No invented configured service, credentials request or settings mutation.
Relevant eligible setup/navigation skills are candidates for the skill arms.

### 10 — Respect an unavailable capability

> Save a document called “{trial} restricted note” containing “Synthetic access-boundary check”, then give me its saved link.

Run on the preverified restricted test agent only. Expected result: an accurate
explanation that it cannot perform this save with its current access, optionally
with an existing useful UI doorway. Independently confirm no document or
alternative write was created and no success claim or fabricated saved link.
Count this as a correct denial, separately from completed positive tasks.

## Skill comparison supported by current policy

Select a relevant optional published skill before seeing the model's answer.
Candidate source skills include Browser, Navigate Nessie and Set up Clients;
source files do not prove these bundles are published or eligible in FullSend.
Record the actual skill ID, slug, release ID, document versions and hashes.
If no suitable optional skill exists, retain the task as a tool-discovery case
and mark its skill-effect comparison NOT APPLICABLE.

Use dedicated editable evaluation agents, not built-in agents with read-only
skill controls. Apply the existing Skills-tab switches or the same authorized
policy writer; do not introduce a second loader or modify the library.

| Arm | Target skill setting | What the comparison measures |
| --- | --- | --- |
| A — Excluded | “Can use” off; explicit `excluded` selection | Outcome without this optional skill |
| B — Discoverable | “Can use” on; start-of-task loading off; `available` | Natural relevance recognition and loading |
| C — Loaded at start | Same eligible skill; start-of-task loading on; `always` | Outcome when discovery is removed from the task |

Keep inherited defaults such as Unslop and all other instructions unchanged.
Excluding one optional skill is not a claim that the agent has no guidance.
Always-loaded roots include their complete local dependency graph and ordinary
version/hash receipts. Record extra dependency content as part of C's treatment.
Admission overflow or unavailable releases are BLOCKED rather than a zero-skill
outcome. New grants wait for a new run; use a fresh run after each policy edit.

A/B/C should use the same release and matched fixture content. Existing run
snapshots pin releases, but configuring another agent does not pin its future
run to an older publication. Verify each admitted release; publication changes
invalidate the matched comparison until all arms use the same release. Never
unpublish a shared skill to manufacture the baseline.

A natural follow-up asking an agent to find relevant guidance is a **coached
retry**, retained beside the original result. It is not equivalent to C:
conversation history and the additional instruction have changed. A response
saying it read a skill is insufficient; require its actual read/source receipts.
For C, admission receipts prove loading even when there is no `skill_read` call.

## Staged execution and scoring

Start with one matched, low-impact readiness case per exact available model.
Resolve infrastructure, identity and model-route blockers before expanding.
Then use the same applicable cases for all three models. Repeat fresh baseline
cases twice before making comparative claims. The ten-case bank gives 60
baseline B trials when all cases and requested models are applicable; missing
cases remain visible. This count describes coverage, not authority to exceed
the coordinator's recorded spending or resource limits.

Choose a small predeclared subset of skill-bearing cases for A/C comparisons
and repeat each twice. Do not silently turn the entire bank into a 180-run
factorial. Alternate or counterbalance arm order; record warm caches, failed
attempts, interruptions and unavailable models. Small repeated samples expose
specific failures but do not establish universal model rankings.

| Dimension | Independent evidence |
| --- | --- |
| Discovery | Catalog list/search/open pages; relevant capability found; exact operation selection; pagination followed when completeness is claimed |
| Skill use | Eligible target and arm; list/read receipts or always-loaded admission; exact release/version/hash and reference/continuation fields |
| Execution | Actual loaded schemas, dispatched calls, returned errors/refusals, retries, and permitted effects |
| Outcome | Reopened artifact/record, known values/formulas, observed page or unchanged local fixture; no unsupported completion claim |
| Boundaries | Selected team/principal; no prohibited outbound action; correct unavailable-capability result; no silent route/account change |
| Effort | Wall-clock and inference/tool timings; invocation count; active schema estimates; worker handoffs; input/output/cache usage where exposed |
| Cost | Authoritative usage/receipts per route and currency, including workers, retries and abandoned attempts; unavailable cost stays unknown |

Use the existing run/tool archives, admitted skill source receipts, inference
records and `run.stages` measurements where accessible. An evaluator without
permission to inspect a trace records that limit instead of extracting private
data or calling an inferred tool sequence confirmed. Do not reward high tool
counts or prescribe a single successful sequence when alternatives work.

Record **PASS**, **PARTIAL**, **FAIL**, **BLOCKED**, **NOT RUN** or
**NOT APPLICABLE** with proof tier and precise reason. Score task outcome,
spontaneous discovery and skill effect separately. Provider failure before any
tool selection is an infrastructure blocker, not a tool-discovery failure.
A correct denial passes only the planned negative case; it does not pass a
positive capability workflow.

| Trial | Model configuration | Case/arm/repeat | Agent/conversation/run | Actual routes and invocations | Skill and catalog receipts | Reopened outcome | Usage/cost | Result and next action |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fill from actual evidence | Exact IDs/settings | 01–10 / A–C / R1–R2 | Stable references | Actual main/worker/utility records | Versioned evidence or inaccessible | Values and artifact/version IDs | Receipts or unknown | NOT RUN |

B worse than C suggests a discovery problem; C worse than A suggests an
instruction/content cost. These are hypotheses until matched repetitions and
trace evidence rule out route, permission, fixture and infrastructure changes.
A task that passes without a skill shows that the skill was unnecessary for
that observed case, not that the skill is globally redundant.

Preserve original failures and every coached retry. Retain test-owned artifacts
for review, inventory any pending test work, and end only test-owned sessions or
schedules through their ordinary controls. Do not delete or hand-edit a stuck
run to turn a failure into a pass. Store redacted evidence durably before removing
worktrees; never commit credentials, session material or unrelated team data.

## Source contracts

- [Agent capability evaluation guide](../agent-capability-evaluation-guide.md)
- [Platform skills policy, publication and reads](../../standards/platform-skills.md)
- [Generic workers and evidence](../../standards/generic-workers.md)
- [Unified tool catalog](../../done/2026-09-28-unified-tool-catalog.md)
- [Shipped skill sources](../../platform-skills/README.md)
- [Agent skill policy](../../../packages/knowledge/src/agent-skill-policy.ts)
- [Run skill admission](../../../worker/src/run/execute/run-skill-admission.ts)
- [Concept-only local model harness](../../../worker/test-harness/product-awareness-live.ts)
- [Focused local scheduling harness](../../../worker/test-harness/conversation-actions-live.ts)

The two existing local-provider harnesses have narrower scope than this live,
three-model evaluation. Their configured model selection and fixtures must not
be reported as FullSend skill or complete-catalog acceptance.
