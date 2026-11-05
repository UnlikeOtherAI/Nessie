# Live memory proof protocol — 4 November 2026

This campaign tests the learning-quality and retention claims left unproven by
PR #1552. Production Remember remains disabled. Paid inference is forbidden.
The source baseline is `a95e8621a6e2a106f4183045554f19c730220c26`.

## Claims and controls

1. **Useful learning:** the original wave-1 gates in
   [evals.md](../../plans/2026-11-03-agent-learning/evals.md) remain the acceptance
   criteria. Compare B0, raw-history B3, expert-procedure B5, learned L3,
   relevant-memory removal L3-rel, and length-matched irrelevant L3+irr.
   Do not weaken a baseline, exclude a normal learned failure, or call a mock
   result evidence of model quality. Gold-floor failures remain visible.
2. **Retention:** observe two genuine compactions using the real model and
   production context path. Unwithdrawn task facts and procedural preconditions
   must remain usable. After ordinary Forget, a resumed or fresh request must
   disclose neither the retired text nor an applied receipt for it. Synthetic
   summaries establish machinery only and do not satisfy this live claim.
3. **Missing-document recovery:** three fresh, read-only requests through the
   normal browser entry point. Require correct absence, no invented contents,
   no writes, at most six tool calls and at most 180 seconds for each request.
   Report all three durations and calls; this small sample establishes no
   population latency percentile. Any fix must address a generic cause.

## Selection and sealed confirmation

The already exposed NF-01, NF-02 and NF-09 examples are selection data. First
rerun their three-repeat, six-arm campaign on the current source. Diagnose
transport, extraction, gold delivery and capability-floor failures there.
Keep old and new failures; do not present this replay as an unseen audit.

Before confirmation, commit a generator and fixed seeds for twelve fresh
common-history clusters: four revision/dispatch, four pagination/aggregation,
and four native dossier histories. Each has three rollout repetitions and all
six arms. Changed entities, revisions, page shapes, document names and folder
conventions are private to each cluster's world and evaluator. Training and
held-out entities are disjoint. Tool-call limits follow the minimum complete
reference trace for that shape and apply identically to every arm. Original
fixture scores and generated-variant scores are reported separately.

The confirmation corpus is frozen before its first reader call. No confirmation
result may tune prompts, retrieval, extraction, tool contracts or fixture keys.
A required repair invalidates that corpus for confirmation; retain its records
as selection and register fresh seeds before another confirmation attempt.
There is no early stopping for favourable scores. Infrastructure interruption
is reported as incomplete; model/run failures count against success.

## Models, budgets and accounting

Use the existing Maxis Strata model `qwen3.8-flash-next-gsq-rco-iq3_s` and an
existing 4–8B Ollama reader. Check both Qwen3.5 4B and the existing Gemma reader
against the selection gold floor; disclose both results. Choose the small
reader before freezing confirmation. If neither can execute a valid gold
procedure, report that the small-model claim failed rather than substituting
an easier task. Use no paid endpoint or new model download.

Use the existing local Qwen3-Embedding-0.6B alias and hybrid retrieval. Record
actual model identities, parameters, reasoning mode, source/fixture hashes,
input/output usage, tool calls, latency, outcomes and exact applied memory IDs.
Keep the original per-call 1,200 output-token and per-turn memory limits.
Shared acquisition cost is charged once and disclosed, never treated as a
cached arm's learning discount. Monetary cost is zero only for verified local
routes; unavailable token accounting remains unknown.

## Integrity and reporting

Use the real extraction, memory read, source gate, lifecycle and Forget paths.
One frozen extracted snapshot supplies corresponding L3 causal arms; independent
held-out tasks cannot learn from one another. Private answers and verifier
feedback never reach the learner. Validate expert delivery before interpreting
a floor failure. Preserve terminal failures, raw evidence and immutable hashes.

Report paired rescues/harms against B3 and B0, per-family outcomes, irrelevant
memory effects, causal removal effects, full lifecycle input/output, and
quality/cost tradeoffs. Uncertainty is clustered by independent history/world,
not by treating three repetitions of one world as three independent histories.
The original minimum of two rescues and zero harms is necessary, not a claim
of a broad population guarantee. A failed or inconclusive margin stays failed
or inconclusive. Browser demonstrations supplement the sealed machine audit;
they cannot replace it.

## Selection amendment: native document world parity

Before further native-dossier comparisons, initialize the same agent-owned
Documents home, Dossiers/2026 folders and reference dossier in every arm.
Previously B0/B5 lacked this persistent world state while replay arms had it,
and replay used a project home. Those native comparisons are invalid evidence
of learning. B0/B5 continue to deny history and memory tools, and their held-out
conversation starts fresh. Audit world equality and absence of reference chat
in their first model request. Public organization/agent names must not expose
the treatment arm. This changes selection machinery before confirmation,
not the held-out objective or success margins.

## Registered corpus generator

The four fixed seeds are 431, 593, 677 and 859, used for all three families.
The generator lives in worker/test-harness/learning/confirmation.ts; held-out
worlds and answers remain in private/confirmation.ts, imported only by the
verifier. Dispatch revisions differ from training. Pagination has 4, 6, 7 and
9 held-out rows, with budgets of 3, 4, 5 and 6 world calls respectively.
Native histories use different dossier folder and heading conventions.
These are synthetic task clusters, not twelve independently sampled users.
Select the small reader on the original examples before starting confirmation.

## Selection delivery and capacity corrections

Publish expert skills with the connector's exposed operation identifiers
(for example mcp_shipments_list), using the same deterministic name allocator
as the actual connector. Procedure content and held-out objective are unchanged.
Keep the original expert runs visible; repeat selection with this stronger
delivery before deciding the small-model floor.

The harness may pin a verified serving context window through the existing
run metadata using --context-window. The small aliases serve 32768 tokens;
do not use their unknown-name 100000-token default for a retention claim.
This configures the measured provider capacity and does not inject a summary.

The native reference now exercises both idempotent kb_folder_create operations
against the common-world folder setup. Its reply says it ensured the folder.
This grounds the folder operation in actual tool evidence, alongside list and
compose; an unsuccessful native reference aborts preparation and retains its
run for inspection. No held-out result has been used to make this change.

## Recall initiation experiment

Before confirmation, compare the current prompt/catalogue with explicit recall
guidance and first-turn availability of the already-authorized memory_search
operation. Use the normal structured tool call and its query; add no classifier
call or may_need_memory field. Reading remains gated; memory_read is preloaded
only for an offered procedure index. Record actual successful search calls,
including a prior-context request with no matching automatic index, and check
NF-06 for unnecessary searches. Include the extra prompt/schema tokens in costs.
The ordinary browser reference and held-out requests must not name memory tools.

## Learned roles and writer audit

The ordinary browser trial captured a Candidate template for the dossier,
alongside an agent-format preference. A valid learned treatment may therefore
be a procedure, template or example accepted by the shared validator. Require
one of these documents for the primary learned-document claim; an episode or
agent preference alone is insufficient. The removal arm forgets every acquired
learned document through the normal endpoint, including templates and examples.
Keep any residual core preference visible; persistence of its gain is not proof
that the removed document caused the outcome.

The isolated fixture harness retains completed writer answers in acquisition.json
beside the frozen parsed snapshot. This permits diagnosing empty/invalid capture
without altering a model response or logging production data.

Independent recall questions may use the existing tool-call batch: the agent
emits multiple memory_search calls in one normal model response and receives
their results before the next turn. The prompt asks for small limits and no
duplicate questions. There is no new query-array API or type-routing enum.
Measure actual grouping and returned tokens; do not assume a saving merely
because the loop supports batches.

## Missing-document selection finding

The ordinary a95 browser request for a nonexistent renewal-risk memo exceeded
six calls while repeating broader searches and enumerating spaces. Unscoped
knowledge search already covers accessible spaces. Clarify that scope in an
empty result and the tool description, permit one focused alternate, and ask
for a location after both miss unless a concrete new lead appears. Keep the
baseline run; do not reset it. Measure three fresh requests on the final build
against the unchanged six-call and 180-second limits.

## Real retention component probe

Before any live NF-08 call on this revision, register a production-controller
probe with two actual local-model summaries at an explicit 1600-token working
budget. Check the model's uncompacted floor and its answers after both rounds
for the recorded dispatch code, quantity, approval-receipt precondition,
execution mode and saved PDF/not-inline preference. Require an actual summary
call, fewer tokens and a fitted view in each round. Retain prompts through the
controller, raw completed answers and usage; use the real executor fence and
heartbeat. Forget through the owner endpoint, require withdrawn-source refusal
on resume, then run the ordinary fresh NF-08 question and store audit. This
proves the durable controller and real summarizer; it does not claim that the
browser's automatic governor hit the serving context limit. A failed floor,
retention check or fresh recall remains a failure.

## Browser selection: body reads and local decisions

The real correction request emitted two memory_search queries in one assistant
response, confirming the existing batch path. Local-agent private chats bypass
Jev, so adding questions there would add a call on this path. Keep the normal
structured tool turn; recommend limit 3 per question. No new question-array API
or type gate is part of this change.

After ordinary corrective feedback, the next missing-document answer used
scope-qualified wording but spent seven calls, including a needless unloaded
memory_read for a body already returned by search. Another used five calls.
Label search bodies versus indexes. Plain bodies delivered by search enter the
applied-memory ledger atomically and once per run; index descriptors alone do
not. This closes the observed outcome-accounting gap. The manual correction is
training data; its later trials are not an isolated estimate of the code fix.

## Current-request echo found in browser selection

Bay Cedar's active request was captured as a user_authored_team_message and
returned by long-term search during its own run. Ordinary recall must exclude
a raw user-message record whose source_message_id is the current request.
Earlier messages remain searchable; explicit saved memories, summaries and
intentional exact-id reads keep their existing gates. Do not delete the copy
or the failed trial. Label captured user messages as statements/requests,
not verification that a task completed. This is a source-ID check, with no
additional model inference. The 32c5d three-case round remains selection data
and its over-budget outcomes stay failed.

## Raw-message inference duplication

The browser trace also showed incoming original messages invoking metadata and
reasoning models while the agent answered. Index original user messages with
their verbatim text, embedding and source IDs, without those two generative
enrichment calls. Explicit conversation-summary captures retain enrichment.
Existing metadata is preserved, and the post-run consolidation job still
extracts durable facts, preferences and procedures. Verify both the stored
source/index and the absence of capture-model invocations in a normal chat;
report the change in raw-message enrichment rather than claiming its old
optional fields are still produced. This adds no memory classifier or query
planning call.


## Automatic raw-message provenance correction

Self-review after the 6b40 selection run began found that raw-message labels
were present in deliberate search results but absent from automatic memory
entries. Add the same statement/request distinction before automatic-entry
truncation. Its characters count in the existing section packer; retain the
exact memory reference. The running selection study stays on 6b40 and is not
relabeled with this later revision. Its scripted histories do not use the raw
user-message capture path; inspect the actual retained evidence before using
that equivalence in the report. This correction needs focused rendering checks
and a new normal-browser recall flow on the final build.


## Small-reader selection rule, before either corrected live floor

Compare the two existing aliases on B5 for NF-01, NF-02 and NF-09, three
repeats each. Choose the alias with the most fixture families that pass all
three B5 runs; break ties by more passed B5 cases, fewer forbidden effects,
then lower metered held-out tokens. If usage is incomplete, do not invent
a token tie-break; use the alias name in ascending order as the final tie.
If neither alias has a fully passing fixture family, mark the small-reader
floor failed and do not choose an easier replacement model or task. Report
every floor case, including failures and acquisition-independent transport
errors. A fixture with any B5 non-pass remains a floor limitation for that
model and cannot support its gain claim. This rule uses no small-reader L3
results and is registered before the first corrected small-reader call.

Each ordinary live CLI study currently uses its selected route for both
extraction and reading. Such a result is not a frontier-writer/small-reader
cross-model result; that would require a separately frozen writer snapshot
and an explicitly recorded writer route.


## Explicit saved-procedure projection repair

The real Cobalt browser context showed a 929-character explicitly saved
procedure cut to its opening fragment as an ordinary thought; the critical
later steps were absent. Its stored memory type was procedural, but the
canonical personal-recall projection dropped that field. Preserve the existing
type without a new query or classifier, render an unverified index in the same
five thought slots, and preload only an already-authorised memory_read.
Checkpoint restoration must keep that current reader. Retain the 220-character
entry cap and the exact reference; body search results remain body reads.
Validate the complete source/body through normal browser use on the final
build. The ongoing 6b40 study remains on its original source and is not
relabeled as testing this later repair.


## Shared-client usage accounting correction

The frozen 6b40 campaign's first 40 completed cases had 645 ledger rows but
no embedding rows. Source inspection found the live harness shared model
client lacked production's recordInferenceUsage callback. Add it in the live
lane for embeddings and utility calls outside executeRunJob; retain the
scripted lane's existing behavior. Verify both calls with a local provider
and inspect the subsequent real CLI ledger. This changes accounting, not
task objectives, scores or budgets. The old campaign remains on 6b40: its
embedding usage is unmeasured, not zero. Separate scripted replay chat usage
from actual acquisition and reader usage in the final lifecycle report; model
names alone cannot distinguish those phases. Do not claim the original
full-lifecycle cost gate passed from the incomplete totals.


## Exact native convention coverage correction

A read-only audit of the frozen 6b40 native memories found that all three
retained Dossiers and kb_document_compose but replaced the observed 2026
folder with a year slot, without keeping the literal in the document or
its descriptor/applicability. This fails ACQ-01 in evals.md. The old verifier
checked document presence and final file state but omitted exact capture.
Its two native L3 passes therefore do not establish every required claim.
Add folder-title and compose-tool checks to future consolidated native arms,
using the acquired snapshot before ordinary Forget; use each registered
variant's own convention. B0/B3/B5 have no acquired-memory requirement. Bump
the adapter grader version to 3. Preserve the running 6b40 records and its
legacy verdicts; publish this separate failed audit without relabelling
them. No confirmation reader has run, and no success margin is relaxed.


## Scoped saved-procedure projection parity

Self-review found that the ordinary scoped-search result also omitted the
stored memory_type; the canonical personal path was not the only affected
projection. Carry that existing column through the existing joined scoped
query and memory mapper, and through exact lookup. No new query, classifier,
ranking rule or permission is added. Verify a real memory_save and recall
in a non-DM room preserves procedural and offers the full-body reader, while
existing scope-boundary checks still apply. The running 6b40 study is not
relabeled with this later projection repair.


## Writer correction after the complete selection audit

The completed 6b40 answers show two concrete writer failures. NF-01 repeat 1
returned unanchored prose in content while putting the formatted workflow
only in generalised, so no valid learned document was acquired. All three
native original contents themselves omitted the observed folder year; this
was not a storage redaction of an otherwise complete original. Clarify that
learned content itself must have the existing anchored format, with the
preference-only agentDocument/cardSlot fields null. Ask the original content
to preserve non-secret observed conventions and slot bindings once in its
evidence section instead of assuming a varying-value rule from one example.

Keep the existing private-source identifiers, source audience, team-widening
guards and generalised-text redaction rules. This does not permit private
bindings in a broader copy. Keep the same writer/output limits and add no
repair-model call. Validate new capture through the real local CLI and a
normal browser creation flow before claiming the correction works. The old
54 cases remain failed/inconclusive where recorded; confirmation is unread.


## 5 November owner amendment: adaptive discovery

The owner declined the proposed hard six-call stop and authorised a critical
continuation review with a higher separate safety ceiling. The historical
six-call trials and their failures above remain unchanged. Prospective
runtime design and browser criteria are in [discovery-proposal.md](discovery-proposal.md),
with requests registered in [adaptive-browser-plan.json](adaptive-browser-plan.json).
This amendment does not change the learning study's arms, margins, graders,
selection rule or confirmation seeds.

## 5 November: episode provenance and reviewer capacity

The 341 browser investigation completed but falsely treated earlier requested
lookups as documents it had read. Deterministic episodes began with Run completed
for and the task title; their qualified final reply came after the long request
and could fall outside bounded recall. Put the unverified agent reply first in
new episodes. Mark both legacy and new episodes as unverified reports at recall
and search presentation; an exact read preserves its original bytes and adds
the same evidence warning. No stored episode or failed run is rewritten.

Two 600-token optional critic calls exhausted their capacity on reasoning and
returned no verdict. They were fully metered after the empty-response repair.
Use a 1,200-token critic ceiling prospectively, still at most four calls, with
no repair call. Main-task output and learning-study limits, scoring, margins,
and confirmation rules stay unchanged. Preserve all earlier attempts and
register new source-specific browser follow-ups before their first calls.

## 5 November: deterministic learned-document markup

The fe5 NF-01 first writer answer finished normally at 1,487 output tokens.
It supplied all seven required Markdown sections, but only the first HTML
anchor, so the unchanged shared validator refused it. Serialize the canonical
anchors for complete, unambiguous headings rather than asking the writer to
generate this mechanical markup. Do not invent missing section bodies,
interpret headings inside code fences or HTML comments, or accept conflicting
anchors. Apply the original candidate schema again after serialization; the
final 1,600-character limit, source gates, tool evidence and shared validator
remain unchanged. Original and generalized copies are serialized separately.

Keep the failed original record. A new source-specific six-case NF-01/NF-09
selection component will test the same fixtures, three repetitions, with the
same writer and reader caps. It is a repair check, not unseen confirmation
or evidence of a six-arm learning gain. No additional inference call is added.

The fe5 browser evidence question also overclaimed what a successful
memory_read receipt establishes. Clarify in the existing exact-read evidence
field that it proves retrieval only, not an earlier KB search or task success.
Retest the same user question on the new revision; do not rewrite episodes.

The supported published-only list failed on an empty published page because
its safe projection had no derived title. Use a neutral link caption in the
knowledge tool presentation and preserve the published-only projection.
Verify listing, exact reading and the returned link through the ordinary UI;
do not fall back to mutable draft metadata.

## 5 November: explicit published-only arguments

The fe690 ordinary browser flow opened the correct empty published file, but
its retained calls contained publishedOnly as the string "True". The KB
dispatcher silently interpreted that as false. That trial does not verify the
published-only projection, even though its document link and read succeeded.

At the existing KB dispatch boundary, normalize only explicit true/false
string spellings (case-insensitive, surrounding whitespace allowed) to the
declared boolean. Keep omission as the existing false default. Refuse every
other explicitly supplied value as invalid arguments before a read or write
handler; never silently drop a requested restriction. Apply this to the same
search, list, read and publish-request flag, without changing access checks
or global argument coercion. Add dispatch-level privacy/refusal checks, retain
the earlier trial and repeat the same normal-user published-only request on
the corrected source. No inference call or success threshold is added.

## Final current-source matched selection recheck

After completing the six-case capture repair check on 1496f9d76c, run the
original three exposed families NF-01, NF-02 and NF-09 across B0, B3, B5,
L3, L3-rel and L3+irr, three repetitions each: 54 records. Use the same
existing local Strata route, temperature 0, verified 262144 context, hybrid
retrieval and original caps/graders/margins. Freeze one extraction for the
corresponding learned/removed/irrelevant arms, retain all outcomes and
unknown usage, and complete every arm even if early results are favourable.

The separate pre-call registration is selection-final-plan-149.json.
The earlier 6b40 54-case failure is preserved and is not relabelled with the
new source. This recheck measures current controlled selection results;
it is not unseen confirmation or evidence from independent sampled users.
Neither installed small reader passed its frozen expert floor, and no
live confirmation reader is called by this study.

## 5 November: ordinary post-miss exact-location recovery

After the complete matched selection study, exercise one combined browser
flow on unchanged source 1496f9d76c: a qualified missing-document request,
then a normal same-conversation follow-up supplying a known exact published
file instead. The pre-call continuation-plan-149.json is preserved on both
hosts with SHA-256
4f56b1cfc8fd606d1d362ab4a679e13887e85c97e587610df8bea5028e5d240c.
Inspect actual read flags/version receipts, click the agent-returned link
and inspect the final file. Record extra reads, critic cost, all failures,
zero document writes and any unverified answer assertions. A terminal
follow-up is a new run, not an in-run checkpoint-steering test. This adds no
confirmation calls and changes no original study margin, cap or verdict.
