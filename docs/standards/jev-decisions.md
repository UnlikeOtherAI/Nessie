# Jev decisions

Jev is Nessie's decision model: it answers choice questions with a probability
per option and cannot generate prose. Every place Nessie asks it goes through
**one helper in two halves** — the generic decision interface in `@deep/agent`
and the Jev transport in `packages/runtime/src/jev.ts`. No caller builds its
own request, byte budget, timeout handling or fallback ladder.

## The interface (deep.agent)

`@deep/agent` exports `ChoiceDecider`: `limits` (max options, bytes per
question, bytes per request), `measure` (the exact bytes a request would send)
and `decide` (one request of named `ChoiceQuestion`s over a shared state,
answered with a `ChoiceAnswer` each, or `unavailable` with a reason:
`no_lane`, `too_large`, `timeout`, `error`).

Three shapes sit over it, each built from two exported halves so a caller that
already owns a request can fold the same questions into it and read them the
same way:

| Shape | Asks | Returns | Halves |
| --- | --- | --- | --- |
| `pickOne` | one question, `none` offered when given | `sure` with the id (`null` for a sure `none`) at `minimum` or above, else `unsure` | `pickQuestion`, `readPick` |
| `checkEach` | one two-option question per item (`yes` / `no`), packed into as few requests as the measured bytes allow, under one concurrency limit and one deadline | per item a sure `yes` / `no` with both sides' probabilities, `unsure`, or `unavailable` for the request that failed | `checkQuestions`, `readChecks` |
| `rank` | one question per batch of candidates, read as a distribution | `ranked` best first, empty when nothing beat `none`; all-or-nothing | — |

Nessie adds one fold, `askAll` (`jev.ts`): several named questions over one
state, packed by the same packer, read as one — every answer or `unavailable`
with the first reason met. It exists for callers whose question ids are pinned
by their audit (`Message.channelDecision` reads choices back by id) and whose
questions differ in shape; `pickOne` would name its one question `pick`.

Rules the helper keeps, made structural:

- **The helper never throws.** Every failure is an outcome the caller reads.
  A `decide` that throws is the transport's deliberate fatal signal (below)
  and propagates through every shape.
- **Oversize is loud.** The packer measures every request with the
  transport's own serializer before sending; a question that cannot fit alone
  is `too_large`. A transport refusal for size after packing is a bug and is
  thrown, never swallowed — `DecisionInputLimitError` no longer reaches any
  caller that packed.
- **One packer, one limiter, one deadline.** A caller never chunks on top of
  the helper. A run that once refused a request over 48 KB now sends it as
  two.
- **Excerpts carry a marker.** Text is cut with deep.agent's `excerpt`, which
  counts code points and ends the cut with `[excerpt]`; Nessie has no second
  cutter.
- **Thresholds are the caller's.** The helper fixes none.

## The transport (Nessie)

`createJevDecider(lane, { component, timeoutMs? })` is the one `ChoiceDecider`
Nessie has, over the existing Ledger client (`createLedgerDecisionClient`,
`POST /v1/vercel/evaluate`, model `typesafe-ai/jev`).

- **The lane.** `JevLane` is `{ client, usage } | null`: the installation's
  client and the attribution its rows are billed to. It is null on an
  installation without a Ledger route, and for a run on a personal
  subscription or a local model, whose evidence stays in its own lane. A null
  lane answers `no_lane` without a request and still measures, so a caller
  trims its evidence against the real caps with or without Jev.
- **Caps and measurement come from `decision-model.ts`.** `MAX_QUESTION_BYTES`
  (24,000), `MAX_REQUEST_BYTES` (48,000), `MAX_CHOICE_OPTIONS` (255) and
  `measureDecisionRequest` are exported; the serializer refuses over the same
  numbers the packer sizes against, and the model id is part of both.
- **Failures.** An abort or a timeout is `timeout`; anything else is `error`;
  `isCreditsExhaustedError` is **rethrown**, because out of credits for Jev is
  out of credits for the generative path a caller would fall back to. A
  caller that must swallow it (memory capture, whose extractions then fail on
  their own) does so at its own boundary.
- **The component rule.** `component` is required and stamped as
  `systemComponent` on every request, over whatever the lane carried:
  `run-preparation`, `context-compaction`, `rule-checks`, `run-decisions`,
  `one-on-one-replies`, `channel-decisions`, `memory-capture`, and for a judge
  that stands in front of a generative call, that call's own component
  (`orchestrator`, `memory-consolidation`), so the ledger shows what Jev
  answered beside what it saved. The client's old default is gone; a request
  without a component is a programming error the attribution refuses.
- **The audit shape.** deep.agent's `DecisionChoice` is
  `ChannelDecisionChoice` (`questionId`, `choice`, `probability`,
  `meetsThreshold`) by construction, so every caller pins the same snapshot.

**Where the lane comes from.** `RunInference.jevLane` carries the run's client
and attribution (`run-inference.ts`), threaded into
`createBuiltinToolExecutor` and onto `BuiltinToolRuntimeContext.jevLane`. A
builtin reads only that; it never reaches the worker's raw
`ExecutionDependencies.decisionClient`, which is live on a subscription or
local run. Memory capture from inside a run takes the lane's client the same
way. Orchestration outside a run (engagement, the channel policy, the
one-on-one turn) builds its lane from the worker's client and the job's
attribution; a background job builds its lane from its stored actor context
after re-resolving the actor's live authority.

**No fallback by contract.** The channel policy is the one caller with none:
`decideChannelActions` turns an `unavailable` outcome into
`JevUnavailableError(reason)`, and the orchestrator's notice names the reason
(`too_large` → shorten the policy; `no_lane` and the rest → check Ledger
evaluation access). The one-on-one judge throws the same error and the worker
answers in the main chat, as it always has. Everything else hands `null`,
`false` or "as before" to its generative judge.

## Callers

| Caller | Component | Shape | Threshold | Timeout | Fallback |
| --- | --- | --- | --- | --- | --- |
| Room engagement (`engagement-decisions.ts`) | `orchestrator` | `askAll` × 4 | 0.8 | 4 s | `null` → generative orchestrator; credits rethrown |
| Channel policy (`channel-decisions.ts`) | `channel-decisions` | `askAll` per policy choice | the policy's | client default (10 s) | none: `JevUnavailableError` → notice |
| One-on-one turn (`one-on-one-decisions.ts`) | `one-on-one-replies` | `askAll` × n | 0.8; 0.95 for a typed card answer | 4 s | plain reply in the main chat |
| Completion, watch (`run-decisions.ts`) | `run-decisions` | `askAll` × 1 | 0.9; 0.8 | 4 s | `null` → generative review / classifier; a thrown error swallowed |
| Prepared outcome (`run-decisions.ts`) | `run-decisions` | `checkEach` | 0.9 | 4 s | `false` → the model reads the results |
| Capture gate (`extraction-gate.ts`) | `memory-capture` | two checks and a pick, folded | 0.8 | 4 s | `null` → both extractions, credits swallowed |
| Consolidation gate (`extraction-gate.ts`) | `memory-consolidation` | `checkEach` × 1 | 0.9 | 4 s | extract as before |

A two-option question asked as a check is answered `yes` / `no` on the wire
(the prepared outcome, the two capture checks, the consolidation check);
the descriptions carry what each side means. The completion digest is
trimmed against the decider's own `measure` — the oldest work step dropped
first until the question fits the cap — rather than a second byte count; a
digest that cannot fit with no steps left is `too_large` and the generative
review runs. The run's judges swallow a thrown transport error too, credits
included: the generative judge behind each pays for its own refusal and ends
the run with it, and a watch gate fails open rather than failing a finished
run.

## The threshold ladder

- **0.7** for a preload or a skill pick: a wrong yes costs tokens, a wrong no
  costs a round.
- **0.8** for a room-level judgement: engagement, the one-on-one shape, a
  watch's disposition, whether a capture holds anything.
- **0.9** where a wrong skip loses work or a person's words: a run's
  completion, a prepared call's outcome, a run's consolidation, a compaction
  verdict.
- **0.95** where Jev acts without the model reading the result: a typed
  answer taken as a card's button.

**Which judges stay generative.** Tool auto-review, the send boundary and
disclosure sharing are never Jev's: a confident classifier mistake there is a
disclosure, not a wasted call. Nothing decided by a classifier holds, refuses,
approves, grants or widens anything; a helper result is evidence for the
caller's own rule.

## Tests

- `packages/runtime/test/jev.test.ts` pins the transport: no lane → `no_lane`
  and no call; the exported serializer measures what the client sends; abort
  → `timeout`; a credits error and a post-packing limit error rethrown through
  every shape; `systemComponent` equals `component`; `askAll` packing and its
  all-or-nothing read.
- Every caller's fixture stubs the client under a real decider, pins the
  question text and what each answer becomes, and uses Czech, slang and
  misspelled inputs, because the code never reads them.
- The mock-LLM harness has no Jev: every scripted run takes the no-lane path.
