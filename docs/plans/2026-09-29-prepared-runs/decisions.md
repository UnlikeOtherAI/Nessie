# The decision helper

Every Jev caller today builds its own request, threshold, timeout, byte budget
and fallback (seven of them, [current-state.md → Jev today](current-state.md#jev-today)).
From here on there is one helper in two halves: a **generic decision
interface** in deep.agent, which the compaction engine, run preparation and
the rule check all use, and the **Jev transport** in Nessie, which is the one
`ChoiceDecider` implementation the product has. This chapter is the one place
the helper is specified.

## deep.agent: the interface and the three shapes

`packages/agent/src/decisions.ts` (see `deep.agent/docs/context-caching.md`
→ "Decisions"):

```ts
export type ChoiceQuestion = { instructions: string; options: Record<string, string> }
export type ChoiceAnswer = { choice: string; probabilities: Record<string, number> }
export type DecisionLimits = { maxOptions: number; maxQuestionBytes: number; maxRequestBytes: number }

/** The product's decision model: one request of choice questions over a shared state. */
export interface ChoiceDecider {
  readonly limits: DecisionLimits
  /** Exact bytes as the transport will send them; the packer sizes with this, never with an estimate. */
  measure(state: unknown, questions: Record<string, ChoiceQuestion>): { requestBytes: number; questionBytes: Record<string, number> }
  decide(input: { state: unknown; questions: Record<string, ChoiceQuestion>; signal: AbortSignal }): Promise<
    | { outcome: 'answered'; answers: Record<string, ChoiceAnswer> }
    | { outcome: 'unavailable'; reason: 'no_lane' | 'too_large' | 'timeout' | 'error' }>
}

export type DecisionOutcome<T> =
  | { outcome: 'sure'; value: T; choices: DecisionChoice[] }
  | { outcome: 'unsure'; choices: DecisionChoice[] }
  | { outcome: 'unavailable'; reason: 'no_lane' | 'too_large' | 'timeout' | 'error' }
export type DecisionChoice = { questionId: string; choice: string; probability: number; meetsThreshold: boolean }
```

Three shapes over it, each built from two exported halves so a caller that
already owns an evaluation can fold the same questions into it and read them
the same way:

| Shape | Question | Answer | Halves |
| --- | --- | --- | --- |
| `pickOne({ instructions, options, none?, state, minimum })` | one choice question, `none` offered when set | `sure` with the id (or `null` for a sure `none`) at `minimum` or above, else `unsure` | `pickQuestion`, `readPick` |
| `checkEach({ instructions, items: [{ id, question, yes, no }], state, minimum, concurrency = 6, deadline })` | one two-option question per item over the same state, **packed by the helper** into as few requests as the measured bytes allow, run under one concurrency limit and one deadline | per item `{ verdict: 'yes' \| 'no', probability }` when sure, `{ verdict: 'unsure', choice, probability }` below `minimum`, or `{ verdict: 'unavailable', reason }` when its request failed — the other requests' items stand | `checkQuestions`, `readChecks` |
| `rank({ query, candidates, none, batchSize = 20, state? })` | one choice question per batch of candidates, read as a distribution; batches above one go through a final round of each batch's survivors | `ranked: [{ id, score }]` best first, empty when nothing beat `none`; scores are an order within the returned list, never a calibrated confidence | — |

Rules the helper keeps, made structural:

- **It never throws.** Every failure is an outcome the caller reads; the
  transport decides which errors are fatal (below).
- **Oversize is loud.** The packer measures every request with
  `decider.measure` before sending; a single item that cannot fit alone is
  `unavailable: too_large` and the rest of its batch goes out. A transport
  refusal for size after packing is a bug and is thrown, not swallowed.
- **One packer, one limiter, one deadline.** `checkEach` owns framing, the
  request count and concurrency; a caller never chunks on top of it. Item
  probabilities are returned for both sides: the chosen side's, and
  `1 − p` for the other, since a two-option distribution sums to one.
- **Excerpts carry a marker.** The helper never cuts text silently; callers
  cut with `excerpt`, which counts code points, not UTF-16 units.
- **Thresholds are the caller's.** The helper fixes none.

## Nessie: the Jev transport

`packages/runtime/src/jev.ts` exports `createJevDecider(lane): ChoiceDecider`
over the existing `DecisionModelClient` (`decision-model.ts:24-36`):

```ts
export type JevLane = { client: DecisionModelClient; usage: LedgerAttribution } | null
export const createJevDecider = (lane: JevLane, opts: { component: string; timeoutMs?: number }): ChoiceDecider
```

- `limits` and `measure` come from `decision-model.ts` itself:
  `MAX_QUESTION_BYTES`, `MAX_REQUEST_BYTES`, `MAX_CHOICE_OPTIONS` and
  `serializeDecisionRequest` are **exported** (`:52-55`, `:60-79`), so the
  packer sizes against the real serializer and `DecisionInputLimitError`
  never reaches a caller.
- A null lane answers `no_lane` without a request; `AbortSignal` aborts map
  to `timeout`; anything else to `error`; `isCreditsExhaustedError` is
  **rethrown**, because out of credits for Jev is out of credits for the
  generative path a caller would fall back to (the room-engagement rule,
  `engagement-decisions.ts:88-91`).
- `component` is required and stamped as `systemComponent` on every request:
  `run-preparation`, `context-compaction`, `rule-checks`, `run-decisions`,
  `one-on-one-replies`, `channel-decisions`, `memory-capture`. Never the
  client's `channel-decisions` default (`decision-model.ts:114`).
- `DecisionChoice` is `ChannelDecisionChoice` (`decision-questions.ts:28-37`)
  by construction, so every caller pins the same audit shape.

**The lane.** `RunInference` gains `jevLane: JevLane` beside `decide`
(`run-inference.ts:321-324`): the same client and attribution the closure
captures (`:114-123`), without a component baked in. It is threaded into
`createBuiltinToolExecutor`'s input (`agent-loop.ts:140-145`) and onto
`BuiltinToolRuntimeContext` (`tool-types.ts:80-186`), which carries no
decision handle today; a builtin reads only that, never
`memoryCaptureConfig.decisionClient` (`builtin-runtime-context.ts:68-72`),
which is unattributed and is not nulled on a subscription run the way
`run-inference.ts:123` nulls the run's. A background job builds its lane from
its stored actor context (`createLedgerDecisionClient`,
`decision-model.ts:96-102`) after re-resolving the actor's live authority.

## Migration: every caller, one PR, no behaviour change

The PR right after the helper moves all seven callers onto
`createJevDecider` + `pickOne` / `checkEach`, keeping each one's questions,
thresholds, timeout and outward contract byte for byte:

| Caller | Shape | Kept as is |
| --- | --- | --- |
| Room engagement (`engagement-decisions.ts`) | `pickOne` × 4 folded in one request | `null` on doubt → generative orchestrator; credits rethrown |
| Channel policy (`channel-decisions.ts`) | `pickOne` per policy choice | **no fallback**: an `unavailable` outcome becomes the notice (`channel-decision-policy.md:59-61`); the helper's outcome is what makes that explicit |
| One-on-one turn (`one-on-one-decisions.ts`) | `pickOne` × n folded; where preparation's questions join | plain reply on doubt |
| Completion, watch (`run-decisions.ts`) | `pickOne` | `true \| null`, `'post' \| 'status' \| null` |
| Prepared outcome (`run-decisions.ts`) | `checkEach` | `boolean` |
| Capture and consolidation gates (`extraction-gate.ts`) | `checkEach` | `null` on anything, credits swallowed at the gate as today (`:79-81`) |

The fixtures each caller has stay and pin the migration: same question
text, same answers, same fallbacks. This is consistency over opportunism,
and it is what makes the new callers (preparation, compaction, the rule
check) ordinary rather than special.

**Settled by the build (N1, N2).** Where the code disagreed with the table
above, the code won and the standard says what is:

- Every caller with question ids pinned by its audit — engagement, the
  policy, the one-on-one turn, completion and the watch — asks through
  `askAll` (`jev.ts`), Nessie's fold over the exported packer and runner:
  `pickOne` names its one question `pick`, which no fixture and no
  `Message.channelDecision` reader expects. `pickOne` stays for new callers.
- A sure `none` is read back as the id `none`, not `null`: Nessie's questions
  offer it as an ordinary option, the snapshot records it by id, and a policy
  author may name a custom option `none`. `readPick`'s null is `pickOne`'s.
- The prepared outcome and the memory gates ask as checks, so their options
  are `yes` / `no` on the wire where they were `done` / `not_done`,
  `substantive` / `filler`, `present` / `absent`, `durable` / `nothing`; the
  descriptions are unchanged and the fixtures name the new ids.
- The channel policy and the one-on-one judge surface an unavailable
  outcome as `JevUnavailableError(reason)`; the orchestrator's notice keys on
  the reason where it keyed on `DecisionInputLimitError`.
- Engagement stamps `orchestrator` and the consolidation gate
  `memory-consolidation` — the components their generative counterparts
  already carry — rather than folding into `channel-decisions` and
  `memory-capture`; the run's three judges keep swallowing a thrown transport
  error, since a watch gate that failed a finished run on exhausted credits
  would be a behaviour change.
- `RunInference.decide` and `RunDecisionEvaluator` are gone rather than kept
  beside `jevLane`; the completion digest is sized by the decider's
  `measure` instead of an 18 KB constant.

## Standard

`docs/standards/jev-decisions.md` (new, routed from `AGENTS.md` →
"Architecture"): the interface, the three shapes, the halves, the transport,
the lane, the component rule, the threshold ladder — 0.7 for a preload or a
skill pick, where a wrong yes costs tokens and a wrong no costs a round; 0.8
for a room-level judgement; 0.9 where a wrong skip loses work; 0.95 where
Jev acts without the model reading the result — and which judges stay
generative: tool auto-review, the send boundary, disclosure sharing
(`tech-and-run-budgets.md:282-285`). No helper result grants, approves or
widens anything.

## Tests

- deep.agent `decisions.test.ts`: packing against a fake `measure` lands 40
  items over a 12 KB state in the number of requests the limits predict, each
  under both caps; one failed request marks only its items; `concurrency` and
  the deadline are honoured (a counting fake); `rank`'s tournament; an
  all-`none` batch; multibyte excerpts.
- Nessie `jev.test.ts`: no lane → `no_lane` and no call; the exported
  serializer measures what the client sends; abort → `timeout`; a credits
  error rethrown; `systemComponent` equals `component`.
- The seven callers' existing tests unchanged and green after the migration.
- Fixtures in Czech, slang and misspelled English (`AGENTS.md:176-177`).
