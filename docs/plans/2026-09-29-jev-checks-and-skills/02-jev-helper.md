# The shared Jev helper

Every Jev caller today builds its own request, its own threshold, its own
timeout, its own byte budget and its own fallback. That was the right way to
learn what Jev is good at, and it is the wrong way to add three more callers.
This chapter specifies one helper the rule check (chapter 3), the skill picker
(chapter 7) and the tool-preloading plan (agent C) all build on. The two
parallel plans design against this interface; anything that would break it is
listed under [Breaking changes](#breaking-changes-none-intended).

## What exists, and what each caller repeats

Jev is `typesafe-ai/jev`, reached through Ledger's `vercel` connector at
`POST /v1/vercel/evaluate` (`packages/runtime/src/decision-model.ts:106-118`).
It answers only `choice` questions — a criteria map of option id to option
text — and returns one chosen option plus a probability for every option
(`decision-model.ts:11-21`). It generates no text. Its limits are enforced
before the request leaves: at most 255 options per question, 24,000 UTF-8
bytes per question including the shared state, 48,000 bytes per request
(`decision-model.ts:50-79`). A reply is checked to name only offered options
and to sum to one within 0.02 (`decision-model.ts:140-152`). Usage goes to the
installation's usage sink with the attribution the caller passed
(`decision-model.ts:134-139`); the client stamps `systemComponent:
'channel-decisions'` only when the caller left it unset
(`completeLedgerAttribution`, `decision-model.ts:114`).

The vocabulary every caller shares is four functions in
`packages/runtime/src/decision-questions.ts`: `choice` (:12-13), `excerpt`
with its `[excerpt]` marker (:16-17), `confidentChoice` (:20-25) and
`evaluatedChoices` (:28-37), which renders every answer into the
`ChannelDecisionChoice` audit shape — question id, choice, probability,
`meetsThreshold`.

What each caller then does on its own:

| Caller | Threshold | Timeout | Byte budget | On doubt, timeout, error | On exhausted credits |
| --- | --- | --- | --- | --- | --- |
| Room engagement, `engagement-decisions.ts:23-26, 88-92` | 0.8 | 4 s | excerpts only | `null` → generative orchestrator | rethrown |
| Channel policy, `channel-decisions.ts:85-100` | policy's, starter 0.8 | client default 10 s | policy ≤ 16 KB on save | **no fallback**: a notice (`channel-decision-policy.md:59-61`) | surfaced |
| One-on-one turn, `one-on-one-decisions.ts:48-55, 158-173` | 0.8; 0.95 for a prepared button | 4 s (`orchestrate-one-on-one.ts:76`) | excerpts | plain reply in the main chat (`orchestrate-one-on-one.ts:238-245`) | swallowed with the rest |
| Completion, `run-decisions.ts:23, 29, 33, 135-152` | 0.9 | 4 s | digest ≤ 18 KB, oldest steps dropped | `null` → generative review | swallowed |
| Watch disposition, `run-decisions.ts:26, 162-177` | 0.8 | 4 s | 4,000-char excerpt | `null` → generative classifier | swallowed |
| Prepared outcome, `run-decisions.ts:184, 205-229` | 0.9 | 4 s | excerpts | `false` → the model reads the results | swallowed |
| Capture gate, `packages/memory/src/extraction-gate.ts:23, 26, 65-98` | 0.8 | 4 s | 4,000 chars | `null` → extract as before | swallowed (deliberately, :80) |
| Consolidation gate, `extraction-gate.ts:105-108, 128-151` | 0.9 | 4 s | ≤ 18 KB or not asked | extract as before | swallowed |

Seven callers, six copies of the same `try { evaluate } catch { return null }`,
two different answers to "what about exhausted credits", and no ranking or
scoring anywhere: every caller picks one option or reads one yes/no.

The in-run handle is `RunInference.decide` (`worker/src/run/execute/run-inference.ts:322-324`),
a closure over the run's attribution with `systemComponent: 'run-decisions'`
baked in. It is `null` on a personal-subscription or local-model run
(`run-inference.ts:82-87, 123`) — those runs' evidence stays in their own lane.

## The interface

One module, `packages/runtime/src/jev.ts`, exporting a safe core and three
shapes over it. Names are proposals; the shapes are the contract.

### The lane

```ts
/** Where a caller reaches Jev from: the run's lane, or an explicit client and attribution. */
export type JevLane =
  | { client: DecisionModelClient; usage: LedgerAttribution }
  | null

export type JevContext = {
  decide: JevLane
  /** The ledger `systemComponent` this caller is metered under. Required, never defaulted. */
  component: 'rule-checks' | 'skill-picker' | 'tool-preload' | 'run-decisions' | (string & {})
  timeoutMs?: number   // default 4_000, the value every in-run caller already uses
}
```

`decide: null` is the no-Jev lane and every helper answers `'unavailable'` on
it without a request. The run gets a lane from a new
`RunInference.jevLane: JevLane` beside the existing `decide`
(`run-inference.ts:321-324`): the same `decisionClient` and `attribution` the
closure already captures (`run-inference.ts:114-123`), without the component
baked in, so each helper caller stamps its own. `decide` stays as it is.

**A builtin cannot reach the run's Jev today, and must not reach the wrong
one.** `BuiltinToolRuntimeContext` (`worker/src/run/tool-types.ts:80-186`)
carries no `decide` and no inference handle; `createBuiltinToolExecutor` is
built at `agent-loop.ts:140-145` without `input.inference`, which is in scope
there. The only Jev a handler can see is `memoryCaptureConfig.decisionClient`
(`worker/src/run/execute/builtin-runtime-context.ts:68-72`), the memory
capture's client, which carries **no run attribution and is not nulled on a
personal-subscription or local-model run** — using it from a tool would bill
the wrong component and put a subscription run's evidence on the
organisation's Ledger lane. PR 1 therefore threads `jevLane` from
`RunInference` into `createBuiltinToolExecutor`'s input and onto
`BuiltinToolRuntimeContext`, and the rule check (chapter 3) reads only that.

### The safe core

```ts
export type JevOutcome<T> =
  | { outcome: 'sure'; value: T; choices: ChannelDecisionChoice[] }
  | { outcome: 'unsure'; choices: ChannelDecisionChoice[] }
  | { outcome: 'unavailable'; reason: 'no_lane' | 'too_large' | 'timeout' | 'error' }

/** One request, with every guard applied. Throws only on exhausted credits. */
export const askJev = (
  ctx: JevContext,
  input: { state: Record<string, unknown>; questions: Record<string, DecisionQuestion> },
): Promise<
  | { outcome: 'answered'; answers: Record<string, DecisionAnswer> }
  | { outcome: 'unavailable'; reason: 'no_lane' | 'too_large' | 'timeout' | 'error' }
>
```

`askJev` does, in order: return `no_lane` without a request when `decide` is
null; measure the serialized request against the three limits and return
`too_large` without a request (today `serializeDecisionRequest` throws
`DecisionInputLimitError` at `decision-model.ts:60-79` — the helper checks
first and never lets that throw reach a caller); call
`client.evaluate({ state, questions, usage: { ...usage, systemComponent: component }, timeoutMs })`;
map an `AbortSignal.timeout` abort to `timeout` and anything else to `error`;
and rethrow when `isCreditsExhaustedError(error)` (the room-engagement rule,
`engagement-decisions.ts:88-91`), because out of credits for Jev is out of
credits for the generative path the caller would fall back to. The memory
gates deliberately swallow that error today (`extraction-gate.ts:79-81`); they
keep doing so until they migrate, and when they migrate they wrap the throw.

### `pickOne`

```ts
export const pickOne = (ctx: JevContext, input: {
  instructions: string
  options: ReadonlyArray<{ id: string; text: string }>   // 1..254
  /** When set, a `none` option with this text is offered; a sure `none` is `{ outcome: 'sure', value: null }`. */
  none?: string
  state: Record<string, unknown>
  minimum: number
}): Promise<JevOutcome<string | null>>
```

One choice question. The chosen option counts when its probability reaches
`minimum` (`confidentChoice`, `decision-questions.ts:20-25`); below it the
answer is `unsure` and the caller does what it would have done without Jev.
Option texts are excerpted by the caller, not the helper: the helper only
refuses a request over the limits. The room-engagement `agent` question
(`engagement-decisions.ts:41-47`) and the one-on-one `earlier` question
(`one-on-one-decisions.ts:102-113`) are both `pickOne` with `none`.

### `checkEach`

```ts
export const checkEach = (ctx: JevContext, input: {
  instructions: string
  items: ReadonlyArray<{ id: string; question: string; yes: string; no: string }>
  state: Record<string, unknown>
  minimum: number
  /** Requests in flight at once. Default 4. */
  concurrency?: number
}): Promise<{
  items: Array<{ id: string } & (
    | { verdict: 'yes' | 'no'; probability: number }
    | { verdict: 'unsure'; probability: number; choice: 'yes' | 'no' }
    | { verdict: 'unavailable'; reason: 'no_lane' | 'too_large' | 'timeout' | 'error' }
  )>
  choices: ChannelDecisionChoice[]
  requests: number
}>
```

Every item is one two-option choice question — `{ yes: item.yes, no: item.no }`
under `item.question` — over the same shared `state`. The helper packs items
into as few requests as fit: each request repeats the state, so the state
must leave room, and a state over about 20 KB fails every item `too_large`
before a request is made (the 18 KB budgets at `run-decisions.ts:33` and
`extraction-gate.ts:108` are the working precedent). Packing is greedy in
item order under the 48 KB request cap and the 24 KB state-plus-question cap
(`decision-model.ts:52-53`); requests run in parallel under `concurrency`; an
item's verdict is `unavailable` when its request failed, and the other
requests' items stand. The prepared-outcome judge
(`run-decisions.ts:205-229`) is `checkEach` with `yes: done, no: not_done`
already, minus the packing.

The verdict carries the chosen side and its probability even when unsure, so
a caller may show "probably keeps this rule (0.7)" without acting on it.

### `rank`

```ts
export const rank = (ctx: JevContext, input: {
  query: string
  candidates: ReadonlyArray<{ id: string; text: string }>
  state?: Record<string, unknown>
  /** Candidates per request. Default 20; at most 254. */
  batchSize?: number
  /** Text for the "nothing here fits" option, offered in every batch. */
  none: string
}): Promise<{
  ranked: Array<{ id: string; score: number }>   // best first; empty when nothing beat `none`
  choices: ChannelDecisionChoice[]
  requests: number
  outcome: 'ranked' | 'unavailable'
}>
```

**How scores are derived: one choice question per batch, read as a
distribution, with a final round across batches.** Jev returns a probability
for every option of a choice question (`decision-model.ts:17-21`), so one
request over twenty candidates yields twenty scores in about 370 ms for about
$0.00003. Per-candidate ordinal questions ("is this candidate relevant: yes /
no") would cost one question per candidate — twenty questions, each carrying
the state, in one or more requests — and would lose the contrast the picker
needs: a yes/no on each candidate says nothing about which of two plausible
candidates fits better, which is exactly the question. The distribution says
it directly.

The price of the distribution is that scores are relative *within a batch*:
they sum to one over that batch plus `none`. So `rank` is exact for up to
`batchSize` candidates and a tournament above it: every batch's candidates
that beat `none` are ranked by their batch score, the top `⌈batchSize / batches⌉`
of each batch go into one final batch, and the final batch's distribution is
the returned order. Two requests deep for up to about 400 candidates; the
skill picker and tool preloading will not see a tenth of that. `none` is
offered in every batch, including the final one, so "nothing fits" has a
probability of its own and an empty `ranked` is a real answer, not an
artefact. A candidate's returned `score` is its probability in the batch that
placed it; callers compare scores only within the returned list and treat
them as an order, never as a calibrated confidence — a caller that needs a
threshold asks `pickOne` over the top few with the `minimum` it wants.

Ordinal questions stay available through `checkEach` for the one case they
fit: an absolute filter ("does this rule have a test at all") where every
candidate must be judged on its own and nothing is being chosen.

### The composable pieces

`pickOne` and `checkEach` are each built from two exported halves, so a
caller that already owns an evaluation can fold the same questions into it
and read them the same way — which is exactly what the one-on-one judge
needs for the skill picker (chapter 7) and for agent C's capability pick:

```ts
export const pickQuestion = (input: Pick<PickOneInput, 'instructions' | 'options' | 'none'>): DecisionQuestion
export const readPick = (answers, questionId, input, minimum): JevOutcome<string | null>

export const checkQuestions = (items: CheckItem[]): Record<string, DecisionQuestion>   // one per item, ids `check:<item.id>`
export const readChecks = (answers, items, minimum): CheckEachResult['items']
```

`pickOne` is `askJev` over `{ [id]: pickQuestion(input) }` then `readPick`;
`checkEach` is the packing loop over `checkQuestions` then `readChecks`. A
folded caller adds the questions to its own map, passes the union to
`askJev` (or its own `evaluate`), and reads its part with `readPick` /
`readChecks` — identical text, identical thresholds, pinned by the same
fixtures. `judgeOneOnOneTurn` (`one-on-one-decisions.ts:154-157`) already
spreads two question sets into one map; a third and a fourth spread the same
way.

### What agent C's plan asked of the helper

`docs/plans/2026-09-29-tool-preloading.md` §9 lists six needs. All six are
met above, and none changes the interface: per-item probabilities are on
every `checkEach` verdict, sure or unsure; the composable builder is the
section above (C's `capabilityQuestions` / `readCapabilityAnswers` are
`checkQuestions` / `readChecks` over its items); `choices` is in every
result; `rank` takes `batchSize` and returns scores, batches in parallel;
`'tool-preload'` is a named component; and the state is serialised once per
request, never once per item — that is what the packing is for. C's 0.7
threshold for "will this turn need capability X?" is C's constant beside
its question and Ondrej's open question (C's §14.1); the helper takes
`minimum` per call and fixes no threshold of its own.

## Rules every helper keeps

- **Never throws, except on exhausted credits.** Every other failure is an
  outcome the caller reads. This is the "doubt, timeout or error falls back to
  the generative path, never to no" rule of
  `docs/standards/channel-decision-policy.md:190-196` and
  `docs/standards/tech-and-run-budgets.md:273-276`, made structural.
- **A lane without Jev answers `unavailable` without a request.** A personal
  subscription or local model run (`run-inference.ts:82-87`), an installation
  with no Ledger route (`decision-model.ts:103-105`), and the mock-LLM harness
  (`docs/mock-llm-harness.md:43-45`) all take this path.
- **Excerpts carry the marker.** Callers cut text with `excerpt`
  (`decision-questions.ts:16-17`); the helper never cuts silently, because a
  question judged on a truncated rule is a wrong question.
- **Every answer is audited in the `evaluatedChoices` shape** (`decision-questions.ts:28-37`)
  and returned as `choices`, so the caller that acts on a pick can pin it
  (`Message.channelDecision`, `channel-decision-policy.md:109-112`; the
  one-on-one snapshot, `orchestrate-one-on-one.ts:256-268`) and an operator
  can tell a confident "no" from an abstention
  (`docs/reviews/2026-09-21-jev-channel-decisions.md:11-14`).
- **The component is the caller's.** `systemComponent` names the feature —
  `rule-checks`, `skill-picker`, `tool-preload` — never the shared
  `channel-decisions` default (`decision-model.ts:114`), so the usage ledger
  can show what each one costs.
- **Thresholds are the caller's, and the standard's ladder applies:** 0.8 for
  a room-level judgement, 0.9 or higher where a wrong skip loses work
  (`run-decisions.ts:18-23`, `extraction-gate.ts:101-105`), 0.95 where Jev
  acts without the model reading the result (`one-on-one-decisions.ts:50-55`).
- **Security judges stay generative.** Tool auto-review, the send boundary
  and disclosure sharing are never routed through the helper
  (`tech-and-run-budgets.md:282-285`). No helper result grants, approves or
  widens anything.

## Which call sites migrate, and when

Migration is optional and later, and it must not change behaviour. In order
of how little they change:

1. **`run-decisions.ts`** — the three judges become `pickOne` (completion,
   watch) and `checkEach` (prepared outcome) over the same questions and the
   same thresholds; the digest builder stays. Their callers keep reading
   `true | null`, `'post' | 'status' | null` and `boolean`.
2. **`extraction-gate.ts`** — `askJev` with the three questions, and the two
   gates keep their exact `null`-on-anything contract; the exhausted-credits
   rethrow is caught at the gate and turned into "extract as before", as now.
3. **`engagement-decisions.ts`** — `askJev` for the request; the reading of
   `engagement`, `agent`, `placement`, `reaction` is unchanged.
4. **`one-on-one-decisions.ts`** — `askJev` for the request; unchanged
   reading. This is also where the skill-picker question folds in (chapter 7).
5. **`channel-decisions.ts` does not migrate onto the safe core.** A
   configured policy deliberately has no fallback: a model error is a notice,
   not a silent generative reply (`channel-decision-policy.md:59-61`). It may
   use `evaluatedChoices` and the packing later, but never the swallow.

None of the five is in this plan's PRs; PR 1 ships the helper with its own
tests, and each migration is a one-file PR when someone touches that file.

## Cost and latency, in one line each

A request is about 370 ms and about $0.00003 (`channel-decision-policy.md:199-201`,
`tech-and-run-budgets.md:281`). `checkEach` over a 15 KB document and 30
rules is one request; over a 60 KB document it is four in parallel, about
1.5 s, about $0.00012. `rank` over 60 candidates is three batches plus a
final, about 750 ms end to end.

## Breaking changes: none intended

- `RunInference.decide` stays. `jevLane` is added beside it.
- `DecisionModelClient`, `DecisionQuestion`, `DecisionAnswer` and the four
  vocabulary functions are unchanged; the helper imports them.
- Agent C's preloading and agent A's layout call `pickOne` / `rank` /
  `checkEach` as above. If either needs a field this chapter lacks, the
  addition goes here first, with the field's default, so the three plans stay
  on one interface.

## Tests (PR 1)

`packages/runtime/src/jev.test.ts`, with a fake `DecisionModelClient`:

- `askJev`: no lane → `no_lane` and no call; oversized state → `too_large`
  and no call; an aborted signal → `timeout`; a thrown provider error →
  `error`; a credits error → rethrown; `systemComponent` on the recorded
  usage equals `ctx.component`.
- `pickOne`: sure, unsure at exactly `minimum - 0.001`, a sure `none`.
- `checkEach`: packing — 40 items over a 12 KB state land in the number of
  requests the byte limits predict, each request under both caps; one failed
  request marks only its items `unavailable`; `concurrency` is respected
  (a counting fake); verdict and probability on an unsure item.
- `rank`: a single batch returns the distribution's order with `none`
  removed; three batches produce a final round whose contents are each
  batch's survivors; an all-`none` batch contributes nothing; `batchSize`
  over 254 is clamped.
- Fixtures include Czech, slang and misspelled instruction and option text,
  because the helper's byte counting is UTF-8 and the standard requires it
  (`AGENTS.md:176-177`; `channel-decision-policy.md:82-83`).
