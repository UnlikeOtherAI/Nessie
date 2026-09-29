# Review (Codex gpt-6-astra): context accumulation and fast compaction

## 1. Verdict

### C22
**Build after changes.** Accumulating a stable conversation prefix and keeping pure mechanics in deep.agent are sound directions, and the principal current-code citations check out. The plan is not ready to implement unchanged: checkpoint validity can miss content and authority changes, the 200-message fallback silently loses history, Jev judges incomplete evidence, and the budget/helper/sticky-set contracts conflict. Resolve these issues and prove retention quality and per-lane cache gains before enabling destructive message pruning.

## 2. Citation check

### C1 — overview
Read overview.md:1–165 and recorded all six open questions. Its premise is substantially supported by C4/C5; "under a second" at overview.md:8 is contradicted by the plan's own batching arithmetic (C15). Actual production provider configuration, cache-hit rates, Jev confidence distribution, external plugin popularity and remote commit history are **not verified** by this review.

### C2 — current state, first half
current-state.md:102–103 says "every call after the first hits the cache up to the previous call's end." This is too categorical: its own :95–99 acknowledges viewer variance and cache expiry. Stable bytes establish eligibility, not an observed provider hit; C8 separates connector support from runtime evidence.

### C4 — premise citations
Verified against the actual source:

- worker/src/run/execute/conversation-window.ts:17–26 implements the 20–39-message step.
- worker/src/run/execute/prompt.ts:444–468 counts rows and applies `conversationWindowSize(total)`.
- worker/src/run/context-window.ts:15–18 has the 0.85 estimate factor and 0.8/0.6 fractions.
- packages/runtime/src/inference/prompt-cache.ts:18–23 hashes sorted tool names, model and the first message.
- packages/runtime/src/tool-catalog.ts:110 initializes `private readonly active = new Set<string>()`.
- packages/runtime/src/run-decisions.ts:61–73 documents and implements a null completion digest when no personal user turn survives.

These citations are substantively correct. The empirical assertion "Within a run, compaction is rare" (overview.md:31) is **not verified** by source alone.

### C5 — deleted messages
The definition is worker/src/run/execute/prompt.ts:392. Its Prisma `where` at :434–441 includes thread, non-system role, optional reply root and optional ticket-work filter, with **no deletedAt predicate**. api/src/services/message-edit.ts:125–130 writes `data: { deletedAt: new Date(), content: '' }`. The plan's deletion claim is correct; the replacement loader must retain the existing ticket-work filter.

### C8 — cache transport evidence
The search finds `cache_control` only in packages/runtime/src/inference/connectors/kimi-messages.ts:3,88–95. kimi.ts:201–203 and :266–268 enable those Anthropic-shaped breakpoints when a cache key exists. openai.ts:127–129 sends `prompt_cache_key`; this does not prove Ledger translates it for Anthropic. codex-responses-protocol.ts:133–135 returns cached tokens alongside total input tokens; downstream normalization must be verified before applying a universal `input + cacheRead + cacheWrite` formula. That downstream normalization was **not verified** here.

### C11 — incorrect redaction assertion
conversation-checkpoint.md:106 says "There is no other redaction path for a message." That is false: api/src/services/agent-card-secret-placement.ts:386–411 redacts credential spans. It **does** set `editedAt`, so ordinary later redaction is detectable; the flaw is the read-before-redaction/write-after-redaction race, not a claim that this path always bypasses timestamps.

### C15 — actual Jev caps
packages/runtime/src/decision-model.ts:50–55 defines 24,000-byte question-plus-state and 48,000-byte request caps. :61–76 checks actual UTF-8 serialized JSON, including model, IDs, question instructions, criteria, escaping and framing. State occurs once per HTTP request, not once per question. This verifies the limits, not the plan's item-count packing estimate.

### C17 — library seam and pin
Verified deep.agent exports: packages/agent/src/context-compaction.ts:74 `selectCompactionSlice`, :192 `collectSourceUrls`, :231 `buildCompactionPrompt`, :275 `buildCompactedMessages`, :292 `compactContext`, :324 `runContextCompaction`; context-management.ts:33 `groupMessages`, :63 `trimConversationToFit`; context-window.ts:15–16 still has 0.8/0.6. Nessie's worker/package.json:30 pins `9a746c62674ebd429658f7d5873fab714634e098`. The claimed seven-commit distance and checkout HEADs are **not verified**; no Git-history commands were requested.

### C22 — scope of evidence
All C1–C22 steps were completed with focused source follow-ups. This is a design/source review: no builds, package tests, rendered flows, live provider calls or production checks were run. Only this report was written; neither plan nor code was changed. Memory supplied a reminder to check resumed authorization; the findings rely on the current source files. Quoted anchors below identify the exact checked statements; hypothetical counterexamples are distinguished from reproduced exploits.

## 3. Design flaws

### C6 — prefix and fill contracts do not agree
**High.** target-layout.md:103 says "The conversation part of the prompt never changes during a run", but :104–106 permits the elder slice to reach into it and assumes the opening conversation is at most 0.5 of the budget. Between checkpoints a later run can open just below 0.75. An immutable conversation already larger than the target makes a 0.5 rebuild impossible. Define what the in-run compactor may change, and account for the protected prefix before setting its target.

**High.** target-layout.md:55 computes an "aggregate over the rows after the cut". Retained decisions, the previous fallback note, the anchor and run-specific input also consume context. Count the actual retained conversation plus its tail, and separately admit the complete transcript. "Loading is then bounded by the trigger" (:58) must not silently discard uncheckpointed rows.

**Contract contradiction.** target-layout.md:137 says "Between boundaries it only grows", while :145–147 permits immediate `release`. This is a legitimate exception, but must be explicit in the cache-stability promise.

### C7 — window arithmetic and reserve
Checked worker/src/run/context-window.ts:22–36 and :59–69, and packages/runtime/src/inference/connectors/kimi.ts:107–116. These are repository window values, not independently verified current provider specifications. For the plan's S = 10,000 tokens:

| W | U = 0.85W | R | A = U−S−R | 0.75A | 0.5A | Proposed capped conversation trigger / target |
| --- | --- | --- | --- | --- | --- | --- |
| 128,000 | 108,800 | 10,240 | 88,560 | 66,420 | 44,280 | 66,420 / 44,280 |
| 200,000 | 170,000 | 16,000 | 144,000 | 108,000 | 72,000 | 108,000 / 72,000 |
| 400,000 | 340,000 | 16,384 | 313,616 | 235,212 | 156,808 | 200,000 / 100,000 |
| 1,000,000 | 850,000 | 16,384 | 823,616 | 617,712 | 411,808 | 200,000 / 100,000 |

The first two rows are correct. target-layout.md:22 defines target as `floor(A × 0.5)`, but :47–48 instead uses half the cap. Specify conversation trigger = min(0.75A, cap), target = min(0.5A, cap/2), and separate transcript thresholds. At 1M the cap fires at 24.3% of A, deliberately overriding the 75% policy.

The reserve is a reasonable initial cushion, not a guarantee for arbitrary provider output/reasoning requirements. Define whether discovered `maxInputTokens` means input-only capacity or total context (target-layout.md:16). The `max(U/4, U−S−R)` floor at :20 overbooks if S exceeds 0.75U−R; reject or shrink an impossible schema payload instead of manufacturing space.

Calibration at target-layout.md:31–37 needs a model/render-version key and matching measured/estimated quantities, including schemas and images. A prior model's ratio is unsafe after a model switch. Clamping chars/4 correction to 2 does not prove safety on non-Latin input.

### C9 — checkpoint validation is not a snapshot protocol
**High.** conversation-checkpoint.md:101–103 checks that neither `max(edited_at)` nor `max(deleted_at)` "is later than the row's `created_at`". An edit while Jev/utility inference is running can occur before the checkpoint is persisted, pass this test and leave a stale note. Capture the source snapshot/revision before reading, then publish only by a revision-checked compare-and-set. Comparing against publication time cannot establish what was summarized.

conversation-checkpoint.md:19–25 requires a unique key containing nullable `root_message_id`. Ordinary PostgreSQL uniqueness permits multiple NULL-root rows; the schema itself documents NULL-distinct uniqueness at api/prisma/schema.prisma:3314–3316. Specify NULLS NOT DISTINCT or appropriate partial indexes, plus tenant-bound foreign keys, to make first-writer-wins real for container threads.

conversation-checkpoint.md:46 stores both cut ID and time, but :103 uses only `created_at <= cut_created_at`. Use a deterministic `(created_at,id)` cursor and order throughout selection, rendering, coverage and CAS. Equal timestamps and late inserts cannot be left to unspecified row order.

### C10 — silent loss and background races
**High.** conversation-checkpoint.md:112 says "`RAW_FALLBACK_MESSAGES` (200) rows at most"; :199–202 also uses that cap when there is no checkpoint. In a 1,000-message thread with 200 short recent turns below the trigger, the previous 800 turns disappear without a faithful rebuild. That recreates the very silent history loss this plan retires. Use a bounded paged rebuild through eligible history, or an explicit durable starting boundary with a visible omission notice; never mark unread history covered.

conversation-checkpoint.md:191–192 uses `UPDATE … WHERE id = <previous> AND cut_message_id = <previous cut>` and :195 overwrites in place. A replacement at the same cut leaves both values unchanged: a stale writer can subsequently overwrite it. The delete at :109–110 has the same ABA problem. Require a monotone checkpoint generation for update and delete, separate from the source revision.

The delayed job at target-layout.md:155–158 updates `Run.activeToolIds` on its old terminal run. A newer run may already have seeded or finished, so changing the old row may not affect the next seed. Commit checkpoint generation and tool-boundary state coherently, and reconcile the seed against that generation rather than assuming the enqueued run is still latest.

### C11 — mutations outside the fingerprint
The Message schema has `editedAt`/`deletedAt` at api/prisma/schema.prisma:3319–3320, but no automatic content/provenance revision. Cases that count/max-edited/max-deleted do not fully cover:

1. **Content/metadata changes without editedAt:** worker/src/control/ticket-work-session-withdraw.ts:99–105 writes content and metadata; worker/src/control/ticket-work-run.ts:194 writes content alone. Whether every such kickoff enters a particular conversation scope is **not verified**, but a universal timestamp invariant does not exist.
2. **Attachments:** worker/src/run/message-attachments.ts:72–85 renders attachment inventory, and :97–109 reads separate Attachment rows. Removal, reassignment, renaming, bytes/thumbnail changes or image unavailability can change prompt content without these Message values moving. A production attachment-removal endpoint is **not verified**; the independent read dependency is verified.
3. **Visibility/provenance:** MessageBasisScope and MessageDisclosureSource are independent relations (schema.prisma:3342–3343). prompt.ts:462–464 joins channel visibility; private-conversation-lineage.ts:41–54 uses it. ACL, binding, hierarchy or lineage changes need not update Message timestamps. Revalidate authority at admission.
4. **Moves:** threadId/rootMessageId are independent fields (schema.prisma:3290,3305). One move across the aggregate scope changes count and is detected. A root move inside an unfiltered thread, or an equal-count exchange across scopes, need not change the three values. A current user-facing move route is **not verified**.
5. **Agent names:** prompt.ts:457–460 loads a live name, rendered for another agent by :107–131. A rename changes historical assistant bytes without updating the fingerprint. conversation-checkpoint.md:117–119's claim that "the conversation does not" change is incorrect for agent renames, although persona-only edits affect the anchor.
6. **Redaction:** the verified secret-redaction path sets editedAt, but can still race publication as described in C9. Do not mislabel it as an always-undetected write.

Use a real source/render/provenance revision and live authorization, rather than adding more aggregate maxima.

### C12 — empty basis is not a permanent room-sharing proof
**High.** conversation-checkpoint.md:143 says "the persisted basis is empty after subtraction, by construction". That is a statement about one destination snapshot. docs/standards/disclosure-boundaries.md:98–100 says a destination implies bound agents; :102–106 says room membership is not general access to everything an agent knows. packages/runtime/src/disclosure-reply-basis.ts:118–137 performs exact scope subtraction, not a permanent authorization grant.

Concrete case: an existing room turn carries `agent:A` basis. A is later bound to that room, so destination subtraction admits the turn into a checkpoint note with empty basis. A is then unbound. Bob still reads the room but has no independent access to A. The original turn's `agent:A` basis fails his live predicate; the note's empty basis passes. No Message count/edit/delete changed. This is a design counterexample, **not a reproduced runtime exploit**. Preserve source dependencies and re-evaluate destination implication before admitting a stored note.

Sharing one checkpoint per agent is safe in principle when its complete source set remains room-readable. Filter all Jev state/questions and utility input before evaluation, not just the resulting note. Account for disclosure-source channels as well as basis scopes (prompt.ts:492–495). Preserve full consumed provenance separately from the destination-relative viewer remainder: private authors alone do not represent every team/project/organisation source, and outside-recipient checks consume more than reply basis (disclosure-basis.ts:213–246).

### C13 — incomplete evidence and inconsistent fallback
**High.** fast-compaction.md:37 supplies content "excerpted to 400 characters"; :39–40 gives only the first 200 characters of a result. Yet :66–69 permits dropping the entire item. A critical instruction at character 401 is invisible. A ≥0.9 score about a head excerpt cannot certify the omitted text. Retain oversized/uninspected material, or evaluate complete source spans under a tested coverage rule.

fast-compaction.md:28–31 asks whether "anything it is asked next" could depend on an item. This is open-ended future relevance, not a bounded choice with known consequences. The compressed index at :53–56 can also omit the evidence needed to judge supersession. Define the retention task and loss metric before treating confidence as safety.

overview.md:89–91 falls back when pruning frees less than a quarter of the prefix. fast-compaction.md:83–90 falls back whenever the target is missed, while :91–95 accepts a quarter of the **over-target amount** after note failure. These are different tests with different denominators. Choose one precise ladder and a hard admission postcondition. Accepting above-target results can cause repeated compaction or overflow; raw-window and hard-trim fallback also contradict :100's "Nothing is ever dropped without a confident answer."

### C14 — keep and human-retention guarantees conflict
fast-compaction.md:124 promises "Never for anything Jev kept", while :85–90 summarizes the elder portion of the pruned list, which still contains kept items. overview.md:85–87 promises human words are never dropped, only excerpted; the utility fallback does not preserve that promise unless all such turns are pinned, potentially making the target impossible. Distinguish Jev-stage keep from final retention and specify exactly what survives utility and hard-trim failures.

### C15 — request count, latency and cost
fast-compaction.md:58 says "24 items (48 questions)" fit under 36KB with state because items are below 1KB. That does not bound **two serialized questions per item**: 24 × 2 × 1KB + 12KB state = 60KB before outer framing. For 24 items to fit at all, each complete pair must average less than 1.5KB; for the claimed 36KB total, less than 1KB. `excerpt` uses UTF-16 slicing (decision-questions.ts:16–17), not UTF-8 byte sizing.

For 150k tokens in 300 messages, the exact request count is **not verified** because neither token count nor message count specifies serialized excerpt sizes. Assuming all 300 are evaluated gives 600 questions; protected messages can reduce that. Conditional arithmetic using the supplied 370ms latency, $0.042/M input-token price and the plan's approximate four bytes/token:

| Encoding assumption | Calls | Six-way service-time lower bound | Approximate billed-input proxy and cost |
| --- | --- | --- | --- |
| Advertised 24 items/chunk | 13 | 3 waves = **1.11s** | At 36KB/request: ≤468KB ≈117k tokens, **$0.004914**; at the plan's separate 600KB assumption: 150k tokens, **$0.0063** |
| 1KB per complete question, 12KB state | 17 ignoring framing; **18** if framing reduces capacity from 18 to 17 paired items | 3 waves = **1.11s** | 600KB questions + 216KB state ≈204k tokens, **$0.008568**, plus overhead |
| Complete 2KB average message repeated in two questions | At least **34** ignoring framing; about **38** if eight pairs fit instead of nine | 6–7 waves = **2.22–2.59s** | 1.2MB evidence + repeated states ≈402–414k tokens, **$0.016884–$0.017388**, before question overhead |

State is repeated per batch, not per question in the HTTP body. Sharing item evidence once in a chunk state would change these counts and must be specified. Actual billing treatment and token counts require ledger measurement; bytes/4 is especially unreliable across languages.

"Under a second" (overview.md:8) is impossible for the plan's own 13-call/six-way/370ms example. p50 ≤1.5s in fast-compaction.md:140 is plausible only as an experiment with small well-packed evidence and little overhead. p95 ≤4s, ≤$0.01 and <20% fallback are not established. The advertised low cost partly comes from removing evidence before judging it.

### C20 — output reserve cannot be spent as written
The plan says "R is subtracted up front and the admission code is otherwise unchanged" (target-layout.md:28–29). worker/src/run/output-admission.ts:33 computes output room as `availableTokens - transcriptTokens`. Subtracting R from that same availableTokens makes the reserved R unavailable to output. Define separate safe-total, input and output budgets and test that admission can spend the reserve without counting it twice.

### C22 — scope, repeated checkpoints and emergency trim
conversation-checkpoint.md:22 says ticket work reads "a differently filtered window", but :103's validation aggregate lists only thread/root/non-system/time predicates. Apply the same `ticketWorkConversationWhere` predicate to candidates, count, fill and validation; the scope key alone is insufficient.

The second and later checkpoint need an explicit composition rule for the previous note, retained decisions and their dependencies. conversation-checkpoint.md:195 says a superseded row is overwritten; fast-compaction.md:11 defines conversation items as Message rows. Specify whether earlier notes are inputs, how their facts survive, and how full source lineage stays valid rather than disappearing when the old row is replaced.

The latest-person pin must cover emergency trimming too. worker/src/run/context-management.ts:110–138 has no person-turn predicate; inference-retry.ts:44–55 calls it on provider overflow. Adding `pin` only to deep.agent's `selectCompactionSlice` (delivery.md:32) cannot establish the promise that the completion judge retains its request after any compaction (delivery.md:86–87). Use a safe stop if the protected request itself cannot fit.

## 4. Risks the plan misses

### C3 — completion and evidence limits
current-state.md:150–155 identifies the completion judge's dependence on the newest human turn. That request must survive successful pruning, utility fallback, crash resume and emergency overflow; a test of the happy path is insufficient. The external plugin's README, star count, remote commit activity and absence of open PRs are **not verified** here and cannot substantiate quality or latency.

### C8 — which lanes benefit
- **Kimi:** explicit Anthropic-shaped breakpoints are sent. Warm-prefix benefit is plausible; an actual hit and ≥80% share are **not verified**.
- **OpenAI / DeepSeek:** the connector supplies a reusable-prefix request path; actual provider caching is not proven by a key alone. The ≥80% target is **not verified**.
- **Codex subscription:** cached-token reporting exists; real prefix reuse and its usage normalization must be measured.
- **Ledger / other OpenAI-compatible routes:** benefit depends on upstream behavior. Claude through Ledger with neither translated breakpoints nor upstream automatic caching gains no cache benefit. Whether that is the deployed configuration is **not verified**.
- **Local backends without prefix caching, and mock providers:** no prefix-cache gain. No reporting alone does not establish that every local backend lacks caching.

A ≥80% share cannot hold for arbitrary follow-ups: large new attachments or volatile suffixes, cold/expired caches, schema changes and checkpoint boundaries can make it impossible. delivery.md:123 needs a defined warm-cache workload and explicit exceptions. target-layout.md:174 says local layout "costs nothing"; expanding uncached input instead adds prefill work, memory and latency. Measure uncached lanes separately before widening them.

### C12 — durability and fresh authority
The row/keyed-job direction agrees with horizontal-scaling/work-durability.md:18–26 and :66–81. A cut-based job key does not serialize a background job against a run-start compactor or another cut's job. Use revisioned CAS, generation-aware retries/invalidation, and ledger attribution for losing-writer calls. Freshly validate the job's captured actor, lane and disclosure authority before reading/evaluating/publishing; enqueue-time actor context is not durable permission after revocation.

### C14 — deadline, shadow and audit coverage
fast-compaction.md:98 uses a four-second **per-chunk** timeout. Three timeout waves can consume about 12 seconds before utility fallback, conflicting with a four-second whole-pass p95 target. Add one operation deadline and cancellation across the actual packed requests.

The <20% fallback share at fast-compaction.md:144–146 is a hypothesis. Scripted decisions (:208–212) test branches, not semantic correctness. Shadow mode deliberately executes utility notes; report the **counterfactual** note-needed rate separately from notes actually executed.

At 300 items and two questions there are up to 600 answers, while `choices` is capped at 400 (fast-compaction.md:165–166). Store paired per-item probabilities or a durable audit reference so decisions remain reconstructable. Use IDs/probabilities rather than content excerpts in broadly readable events, and apply the correct derived-data disclosure gate.

### C16 — is Jev fit for retention?
How often Jev is ≥0.9 on real retention decisions is **not verified**. No confidence distribution, calibration curve or downstream task evaluation is supplied. Probability is not a proof, especially when the prompt omits crucial evidence. The future-relevance question at fast-compaction.md:28–31 is considerably less bounded than choosing among known actions.

If confident no answers are rare, most tokens remain. The plan's own fallback says "Otherwise `selectCompactionSlice` ... runs over the pruned list" (fast-compaction.md:85–88), and missing/failed/oversized Jev starts at that same note step (:97–100). In that regime the design is today's utility compaction plus Jev latency, cost and failure modes. Moving from 0.75A to 0.5A requires removal of at least one-third of starting tokens, more after overshoot; a count of confident items does not prove that reduction.

Run a representative experiment measuring false omissions on follow-up questions, confidence calibration, token-weighted reduction and counterfactual fallback share. Include constraints late in long messages, multilingual text, corrections, cumulative decisions, attachments and non-repeatable tool results. Do not lower the threshold merely to meet the target. If retention quality or reduction fails, ship safe accumulation with utility checkpoints and retain Jev only for proven tool-result cases.

### C18 — background accounting and library drift
The background note is attributed to an already completed run (fast-compaction.md:147–150; delivery.md:95–101). Specify durable post-terminal usage recording, budget reservation, idempotency and exhausted-credit behavior; a completed run's in-memory invocation sink is not a persistence contract. conversation-checkpoint.md:90's "costs them nothing" can mean no synchronous wait at best, not zero financial cost or a guarantee that the next run will not wait.

D1 and N1 alter two copies of window arithmetic (delivery.md:32–34,48–49). Prefer a shared configurable pure implementation or explicit cross-package parity tests. Verify the installed pinned package, not merely the newer source checkout, and avoid changing other deep.agent consumers' defaults unintentionally.

### C19 — rollout evidence is incomplete
The shadow stage evaluates N1's tool groups (delivery.md:136–141), then enables N2's human/agent messages (:142–143). These are different tasks and evidence distributions. N2 needs its own conversation shadow/replay quality gate. A zero count of dropped humans (:127,139–141) cannot detect semantic loss through a head excerpt or generated note. The 30-turn cache script (:123) may never cross a large-window boundary: use token-sized histories that cross at least two, then test facts from before the first.

Add release-blocking tests beyond delivery.md:154–178: edits/redaction during evaluation, same-cut ABA, NULL-root concurrency, tied timestamps, authority/binding changes, a delayed job after a newer run, atomic checkpoint/tool-boundary recovery, attachment changes, >200-message invalidation, repeated-note provenance, oversized pinned requests, utility failure and provider overflow. Test actual UTF-8/JSON packing, plus semantic quality with real Jev; mocks cannot establish its fitness.

The plan describes environment flags read once per run (delivery.md:147–150) but a Ledger-only rollout (:142–143). Specify the lane/cohort predicate and how queued jobs capture and recheck it. Remove rollback flags only after evidence gates pass, not merely after a week.

### C22 — image admission breaks append-only rendering
worker/src/run/message-attachments.ts:51 sets `MAX_IMAGES_PER_PROMPT = 6`; :166–183 prioritizes newest pictures and traverses IDs in reverse. Appending a seventh image can remove image bytes from an older retained turn without an edit or compaction. This contradicts target-layout.md:67's "never rewritten between compactions; only grows". Define a stable image-admission contract or explicitly account for this cache invalidation. The fill estimate counting every stored image at 1,500 tokens (:55–57) also differs from actual capped admission. Add provider-byte equality tests for image appends and changing image availability.

## 5. Consistency with the tool-preloading and Jev-helper plans

### C17 — deep.agent / Nessie ownership
The split is consistent with deep.agent/AGENTS.md:26: "Nothing product-specific belongs here." Put pure grouping, selection, application, configurable arithmetic and generic evidence builders in deep.agent; keep Prisma, tenants, authorization, Jev transport, attribution and rollout in Nessie. Do not import Nessie's DecisionQuestion, ledger or provenance types into the library. Preserve the pinned-package `prepare`/`prepack` contract at deep.agent/AGENTS.md:28 and test the installed pin.

### C18 — dependency graph
N1 calls `checkEach` on `inference.decide` (delivery.md:51), while the helper introduces `RunInference.jevLane` (02-jev-helper.md:65–79). The dependency graph at delivery.md:74–76 must explicitly gate N1 on the agreed helper interface and extensions. delivery.md:113 says "six additions", but fast-compaction.md:183–197 lists five.

### C20 — full cross-plan comparison
Aligned intentions: `Run.activeToolIds`, terminal persistence, structural call-recency pruning, sorted tool IDs, immediate model release, shared per-request state, caller-owned 0.9 thresholds, and Jev outside deep.agent. Mismatches and unresolved contracts:

1. **Boundary terminology/recency:** tool-preloading.md:465–476,684 still names a stepped-window advance; target-layout.md:122–142 replaces it with a checkpoint. Update both. Using checkpoint `created_at` as the next recency boundary (:139) excludes calls made before a delayed checkpoint job committed; use a covered run/message watermark.
2. **Sticky identity:** C reads the previous completed run in `Run.threadId` (tool-preloading.md:295–298); the checkpoint is keyed by org/thread/root/agent/scope (conversation-checkpoint.md:19–24). Define one scoped seed/shrink identity, including continuations, so agents, reply roots and ticket-work runs do not perturb one another.
3. **Sticky precedence and half budget:** A says the next run seeds sticky tools first (target-layout.md:129–137). C actually orders catalog, **skill**, sticky, history ... and cuts at half budget on every seed (tool-preloading.md:266–273,624–629). A prior run can load more than half, or a skill can consume space before sticky tools, causing ordinary next-run shrink without a compaction. Either restore sticky tools within the full budget and add preloads only into spare space, or explicitly accept that exception; current promises conflict.
4. **Shrink function ownership/atomicity:** A names `shrinkStickyToolSet` as "C's function" (target-layout.md:153–154), but C defines no API of that name. Agree its owner, scoped inputs, generation/cursor, result and atomic persistence. Resolve C PR2 versus A N3 wiring so they do not duplicate implementations.
5. **Helper context and outside-run lane:** A and C assume `{decide, component, usage, timeoutMs}` (fast-compaction.md:178–181; tool-preloading.md:646–648). B has `decide: {client,usage} | null` and no top-level usage (02-jev-helper.md:65–74). A must use `inference.jevLane`; a background job supplies the same typed lane, not a bare client as fast-compaction.md:194–197 suggests. B already supports outside-run clients, subject to fresh product authorization.
6. **Concurrency:** A asks `maxInFlight` default six (fast-compaction.md:186–187); B exposes `concurrency` default four (02-jev-helper.md:157–158). Explicitly choose six at one orchestration layer. Independent per-chunk helper limiters do not enforce a global six-request cap if each helper splits further.
7. **Two questions and packing ownership:** A packs 24 semantic items itself (fast-compaction.md:58–62,188–190); B packs one question per check item into exact-byte requests (02-jev-helper.md:170–179). Map stable IDs to `(sourceItemId, needed|verbatim)`, join results conservatively, and let one packer own framing, call counts and concurrency. State-once encoding is already agreed.
8. **Probabilities:** A wants both answer probabilities (fast-compaction.md:183–185); B returns the selected side and its probability, even when unsure (02-jev-helper.md:160–164,183–184). This suffices for selected-no ≥0.9, but logging both values needs an extension or a documented normalized binary-complement rule.
9. **Oversize and partial failure:** A asks oversized items to be `unsure` (fast-compaction.md:191–193); B returns `unavailable: too_large` and preserves other successful requests (02-jev-helper.md:163–164,173–179). A's error path starts with the unpruned list (fast-compaction.md:97–100). Define per-item retention versus whole-pass fallback, including one failed question of an item pair.
10. **Audit and builder names:** A/C describe `evaluatedChoices`; B returns `choices` (02-jev-helper.md:166). B calls the composable APIs `checkQuestions` / `readChecks` (:244–245); C proposes `capabilityQuestions` / `readCapabilityAnswers` (tool-preloading.md:655–658). These can be domain wrappers, as B explains at :261–268, but must not become competing generic exports.
11. **Sibling cost example:** B says a 60KB shared document becomes four parallel requests (02-jev-helper.md:332–334), while :173–177 rejects shared state above about 20KB. Packing questions cannot shrink that state. Four 370ms parallel calls also have ~370ms service time, not 1.5s. Fix this example before inheriting it into A's estimates.

## 6. Answers to the plan's open questions

### C21
1. **200k cap: accept provisionally as a configurable ceiling.** overview.md:147–150 — define capped target and physical input limits explicitly, then tune by lane from real prefill/cache/spend evidence; it is not a performance guarantee for uncached backends.
2. **Production lanes / Ledger Anthropic caching: not verified; require a wire-level, ledger-backed canary.** overview.md:151–155 — the checkout proves Kimi breakpoints and an OpenAI-compatible key, not deployed routing or translation. Inspect actual enabled routes and warm/cold repeats without exposing credentials; rule out upstream automatic caching before concluding a Claude route gains nothing.
3. **Human messages: newest request verbatim; older turns may be source-linked excerpts or a faithful note under an explicit contract.** overview.md:156–158 — prohibit whole-item loss based on head-only Jev evidence, preserve constraints through every fallback and keep source mappings. An absolute promise to retain every old word in bounded context is impossible.
4. **Keep one checkpoint per agent and conversation scope, with live source validation.** overview.md:159–160 — agent-specific rendering and notes justify the granularity; sharing by room alone introduces authorship/policy ambiguity to save a small evaluation cost.
5. **Do not carry the entire in-run note across runs by default.** overview.md:161–163 — tool findings and private intermediate reasoning need explicit provenance and freshness; verify that necessary durable findings reach the posted reply or the existing admitted-checkpoint path.
6. **Shadow evaluation is appropriate, gated by evidence rather than one week.** overview.md:164–165 — evaluate message and tool-group compaction independently with token-sized histories, semantic-loss tests, proper credits/authority and real-provider measurements before activation. This recommendation does not authorize deployment during the read-only review.

## 7. Top changes, ranked

### C22
1. **Make checkpoints source-versioned and authorization-safe.** Touch `conversation-checkpoint.md` and `delivery.md`: deterministic cursors, NULL-safe uniqueness, source-snapshot and generation CAS, complete provenance, live destination checks and mutation/race tests. This closes stale-note disclosure and same-cut overwrites.
2. **Define loss-aware bootstrap, invalidation and repeated compaction.** Touch `conversation-checkpoint.md` and `target-layout.md`: replace silent 200-row truncation with a bounded rebuild or explicit starting boundary, compose prior notes/decisions, count retained material, and guarantee feasible admission and newest-request survival through failures.
3. **Prove Jev retention quality before whole-message pruning.** Touch `fast-compaction.md`, `delivery.md` and `overview.md`: no whole-item drops from incomplete previews, exact two-question byte packing, one limiter/deadline, coherent fallback guarantees and an independent message-compaction quality gate. Replace the subsecond promise with measured bounds.
4. **Unify budget arithmetic and provider acceptance.** Touch `target-layout.md` and `delivery.md`: separate total/input/output room, define capped targets, handle oversized schemas/pins, calibrate normalized usage, and make cache targets conditional on a specified supported warm-cache workload, including image behavior.
5. **Reconcile the three plans' integration contract.** Touch `target-layout.md`, `fast-compaction.md`, `delivery.md`, `../2026-09-29-tool-preloading.md` and `../2026-09-29-jev-checks-and-skills/02-jev-helper.md`: agree sticky scope/generation/restore precedence, atomic shrink ownership, `jevLane`, `concurrency`, paired IDs, probabilities, `choices`, failure semantics and dependency order; verify the installed deep.agent pin.

## Disposition

The three plans this review and its sibling read were consolidated into
`docs/plans/2026-09-29-prepared-runs/` (chapters named below) and
`deep.agent/docs/context-caching.md`. Every finding was checked against the
code before it was acted on. Counts: 54 fixed, 2 adopted, 2 rejected,
2 deferred.

### Citation check

- C1 "under a second" — **fixed**: `compaction.md` → "Latency and cost" gives the measured shape (≈ 1.2 s p50 at 300 items, linear growth, in the background); no sub-second promise anywhere.
- C2 "every call after the first hits the cache" — **fixed**: `current-state.md` states eligibility, not hits; measurement is per lane and per gap.
- C4 premise citations — verified; "compaction is rare" — **fixed** by removal (no frequency claim).
- C5 deleted messages, ticket-work filter — **fixed**: `conversation-checkpoint.md` → "The key" applies `ticketWorkConversationWhere` to candidates, count, fill and validity; deleted rows are skipped at render.
- C8 cache transport — **fixed**: Ledger verified to pass bodies through and record provider usage (`provider-usage.ts:58`, `:103-104`) and to expose `/v1/messages`; `prompt-layout.md` adds the `anthropic-messages` lane through it and a key on the codex lane; cache accounting is measured on the ledger rows, per lane.
- C11 "no other redaction path" — **fixed**: `current-state.md` cites the redaction path (`agent-card-secret-placement.ts:401-410`, sets `editedAt`); the read-then-write race is closed by the source-revision CAS (`conversation-checkpoint.md` → "When it is written").
- C15 caps — verified; packing — **fixed**: the helper packs against the exported serializer (`decisions.md`).
- C17 seam and pin — verified; the ownership split is `overview.md` → "Ownership".

### Design flaws

- C6 immutable conversation vs 0.5 target — **fixed**: `compaction.md` → "Two boundaries" states what the in-run compactor may change and the over-target case. Fill counting only rows after the cut — **fixed**: `prompt-layout.md` → "Fill is measured". "Only grows" vs `release` — **fixed**: preloads cannot be released; the model's own release is the stated exception (`prompt-layout.md` → "The tool set").
- C7 target when the cap binds — **fixed** (`min` formulas); `maxInputTokens` meaning — **fixed** (stated); the `U/4` floor — **fixed** (`ContextPlanError`, no manufactured room); calibration keyed by model, same quantities — **fixed**.
- C9 snapshot protocol — **fixed**: `source_revision` read before the rows, CAS on publish, monotone `generation` for update and delete; NULL-safe uniqueness — **fixed** (`conversation_key`); `(created_at, id)` cursor — **fixed** throughout.
- C10 silent 200-row loss — **fixed**: a token-bounded raw window with the count in the state block (`conversation-checkpoint.md` → "Without a valid row"); same-cut ABA — **fixed** (`generation`); the delayed job writing `Run.activeToolIds` — **fixed**: no job writes to a run row; the shrink runs at the seed point when the generation moved.
- C11 mutations outside the fingerprint — **fixed** by `Message.updated_at @updatedAt` (content, metadata, root, delete, redaction) plus live rendering of names and attachments (a cache miss, not staleness) and live authority (below); the plan states agent renames change bytes.
- C12 empty basis not a permanent proof — **fixed**, the counterexample verified (`impliedByDestination` includes live bound agents, `disclosure-reply-basis.ts:198`): the row stores the pre-subtraction union and admission re-subtracts the live destination; filtering happens before Jev sees anything; `covered_sources` kept beside `covered_basis`.
- C13 head-only evidence — **fixed**: Jev drops only what it saw whole or what keeps a fetchable reference (`compaction.md` → "The decision interface"). The open-ended `needed` question — **rejected** as a change: it stays, bounded by the 0.9 bar on a confident no, the whole-item rule and the shadow gate, which is the loss metric the review asks for. Inconsistent ladder — **fixed**: one ladder, a hard postcondition, no above-target rung.
- C14 keep vs retention — **fixed**: stated honestly; person turns survive the note stage as excerpts; the emergency trim pins only the newest.
- C15 request count, latency, cost — **fixed**: recomputed at ≈ 18 items per request, one limiter, one deadline; `excerpt` counts code points.
- C20 output reserve double count — **fixed**: three budgets (`prompt-layout.md`).
- C22 ticket-work predicate — **fixed**; repeated checkpoints — **fixed** (`compaction.md` step 2: the previous note is the next one's input; kept items re-judged); the pin through emergency trim — **fixed** (the trim pins and stops safely when the pin cannot fit).

### Risks

- C3 the request through every path — **fixed**: a test walks pruning, the note, resume and overflow.
- C8 lanes — **fixed**: per lane, per gap, cold rows beside; local lanes measured separately.
- C12 durability and fresh authority — **fixed**: the job re-resolves live authority; a lost CAS is a wasted call with its own attribution.
- C14 per-chunk timeout — **fixed** (one deadline); counterfactual reported separately — **fixed**; the 400-entry cap — **fixed** (`verdicts` by id, uncapped, no content).
- C16 Jev fitness — **deferred** to the shadow stage, which is that experiment: 200 compactions per boundary, with a stated exit (`tools-only`) if message-level pruning fails.
- C18 background accounting — **fixed** (a durable ledger write through the job's attribution); library drift — **fixed** (one copy).
- C19 rollout evidence — **fixed**: separate gates per boundary, token-sized histories, the release-blocking test list, lane-scoped flags read by the job, flags removed on evidence.
- C22 image admission — **fixed**: an in-order contract, re-applied only at a boundary.

### Consistency (section 5)

1. terminology and watermark — **fixed**; 2. sticky identity — **fixed** (the conversation key); 3. precedence and half budget — **fixed** (restore whole, seeds in the half); 4. shrink ownership — **fixed** (deep.agent's `shrinkToolSet`, called at the seed point); 5. lane shape — **fixed** (`JevLane`, the job builds one); 6. concurrency — **fixed** (6, one limiter); 7. packing ownership — **fixed** (the helper); 8. both probabilities — **fixed**; 9. oversize and partial failure — **fixed** (per-item `unavailable` kept, whole-pass only with no answer); 10. names — **fixed** (one set); 11. the sibling cost example — **fixed** (removed).

### Answers to the open questions

1. cap — **fixed** as a configurable 200k. 2. canary — **fixed** (baseline per lane on a real provider before N3). 3. human messages — **fixed** as answered. 4. per agent — adopted. 5. in-run findings not carried — **rejected**: the product decision is to carry tool work, implemented under the same lineage rule as messages with stated bounds (`conversation-checkpoint.md` → "Carried tool work"). 6. evidence-gated shadow — adopted.

Deferred beyond C16: the `RunCheckpoint` admission staleness the same counterexample exposes is noted in `conversation-checkpoint.md` and not changed by this plan.
