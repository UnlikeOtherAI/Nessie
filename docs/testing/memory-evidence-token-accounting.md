# G4 evidence token accounting

G4 measures avoidable evidence carried into a turn. Score a synthetic evaluation
arm using a frozen per-history oracle and observations from the packed prompt
payload and every explicit memory read delivered during the turn.

## What the scorer reports

Each observed query reports classified token counts for packing, reads, and both
together. The denominator is required, useful optional, irrelevant, redundant,
and harmful evidence tokens. The numerator is irrelevant, redundant, and harmful
tokens. The output includes the absolute avoidable count, the evidence
denominator, and the full token count including transport and rendering
overhead. Missing required evidence belongs in the retrieval results. It
cannot contribute tokens that were never delivered.

Within each history, divide the sum of avoidable tokens by the sum of evidence
tokens across its queries. The report keeps the absolute avoidable counts for
every query and history assignment. Different trials of the same history must
stay in the same history with distinct query keys, as declared in the frozen
oracle. Use separate captures with the same oracle for different arms.

The primary reports automatic packing and the whole turn separately. Each is
the arithmetic mean over all histories frozen as answerable. Fully observed
answerable histories with zero evidence tokens contribute zero to that mean.
Their raw 0/0 ratio remains null, and empty retrieval is still subject to the
separate grounded-success check. The worst-decile ratio is the mean of the
largest history ratios after rounding the number of histories to take up to
the next whole number. For example, it uses two histories out of eleven. Ratios
are fractions without display rounding. A cohort with no answerable histories
has a null primary ratio.

The conditional mean gives equal weight to every history with a defined ratio
and states its history count. It includes no-answer controls that received
evidence. A fully observed channel with no evidence tokens still contributes to
the absolute counts, including any overhead. The top-level pooled ratio
describes the measured token volumes.

Any assigned missing observation leaves the affected history ratio and both
primary and conditional means unknown. Observed counts remain available for
investigation. Every history must explicitly declare its answerable cohort in
the frozen oracle.

## Supply the oracle and observations

Use Node 24 from the repository root.

    node worker/test-harness/recall-benchmark/score-evidence-tokens.mjs oracle.json capture.json

The oracle names the revision, one pinned tokenizer identifier, and expected
histories and queries. Each query maps stable placement IDs to source span IDs
and frozen classifications:

    {
      "revision": "example-v1",
      "tokenizer": "fixture-tokenizer@artifact-digest",
      "histories": [{
        "id": "history-1",
        "answerable": true,
        "queries": [{
          "id": "q1",
          "placements": {
            "initial": {"span":"policy-v2:budget","classification":"required"},
            "allowed-lookup": {"span":"policy-v2:budget","classification":"usefulOptional"},
            "repeat-lookup": {"span":"policy-v2:budget","classification":"redundant"}
          }
        }]
      }]
    }

A placement describes a distinct occurrence in the turn. Use source identity
and a frozen occurrence or purpose rule to join a delivery to its placement.
The same source span can be valuable in an explicit read for an independent
purpose. It can also be redundant if repeated without that purpose. Decide
those labels before the comparison. Keep the source span and placement IDs even
when they refer to the same text. Declaring multiple placement IDs after seeing
a run does not establish that its extra deliveries were useful.

A complete capture lists both channels, even when one is empty. Capture IDs are
unique across the two channels within a turn. Each payload supplies the exact
number of tokens and a contiguous partition of half-open token offsets covering
every position from zero to that count:

    {
      "oracleRevision": "example-v1",
      "tokenizer": "fixture-tokenizer@artifact-digest",
      "turns": [{
        "history": "history-1", "query": "q1", "status": "complete",
        "packed": [{
          "id": "initial-block", "tokenCount": 4,
          "ranges": [
            {"start":0,"end":1,"overhead":true},
            {"start":1,"end":4,"placement":"initial","span":"policy-v2:budget"}
          ]
        }],
        "reads": [{
          "id": "read-1", "tokenCount": 3,
          "ranges": [
            {"start":0,"end":3,"placement":"repeat-lookup","span":"policy-v2:budget"}
          ]
        }]
      }]
    }

Here the query carried seven tokens, six of which were evidence. Three evidence
tokens were avoidable, a ratio of 0.5. The same source span appears twice, with
different roles. To declare an unavailable capture, use a turn with
`"status":"missing"` and a reason instead of the two payload arrays. Partial
delivery ledgers must use this missing status.

Produce counts by tokenizing each complete delivered payload with a pinned
tokenizer build and vocabulary, keeping its source offset map. Use the
serialization and text boundary recorded at delivery. Tokenizing each
individual evidence span separately changes counts at joins, so tokenize the
whole payload once and project the frozen source annotations onto its tokens.
Use one offset convention, such as UTF-8 byte ranges, for both provenance and the
tokenizer mapping. For a token overlapping both overhead and one evidence
class, assign it to that evidence class once. If a token crosses different
evidence classes, apply a boundary ownership rule recorded in the frozen oracle.
Keep the turn missing if no frozen rule decides ownership or if the tokenizer
cannot return a trustworthy offset mapping. Any remaining formatting-only
positions are overhead. The scorer validates the supplied token partition and
the oracle join. It relies on the capture adapter for delivery completeness and
tokenizer provenance.

Count each newly delivered memory payload once. Include each new explicit memory
read result across the turn, even if the same span appeared earlier. Mere
transport retries, replay of unchanged transcript context, and candidate
payloads never delivered to the reader are excluded. The result describes
evidence volume under the pinned tokenizer, rather than provider billing.

## Current K08 evidence

**G4 is unknown for existing K08 observations.** The current learning
collector records tool names and the largest main call's memory-section token
estimate. Recall rows identify injected thoughts. The recall benchmark also
records a packed token estimate and selected memory IDs. These artifacts lack
the delivered spans and offsets needed to identify avoidable evidence across
packing and the whole turn.

The original Maxis result has five observed first provider requests for six
cases. Those five report that a search returned the exact rule. The result
contains presence checks, model usage and tool names. It cannot account for the
tokens in those deliberate reads or their replay. G4 remains unknown for the
original pilot and any arms that used its capture.

## Frozen date-exception capture

`k08-evidence-fixture.mjs` defines a separate K08-shaped case with a request
during a date-limited exception and one after expiry. It freezes five source
bodies, including a related date detail, an unrelated warehouse detail and an
incorrect rule. The expired exception is useful context because it states its
own expiry. A deliberate delivery of an already visible full span is redundant
in this fixture. Each case starts with a fresh run, so rendering the same
evidence at another transport boundary in the same run cannot create a new
placement.

Use the native journey's existing observer on the final OpenAI chat request
body, after message serialization. Before launching either case, seed exactly
the checked-in `sources` as plain semantic saved memories scoped to the
synthetic journey. Keep the exact bodies and bind the generated UUIDs by source
key. Use a fresh conversation for each case, the exact fixture query, and the
same model, tokenizer and capture revision across compared arms. Steer the runner
through its normal chat entry point. An observer that saw a request should pass
it to `observe` once it has a successful upstream handoff. Keep the request in
forwarding order. Forward no utility or evaluator request to this API. Unless
the observer can reconcile the forwarded requests against the completed run,
leave the case missing.

First verify the serving profile names the expected model and tokenizer pack,
then compute the tokenizer pin locally. Run these commands from the repository
root, substituting the interpreter, Strata tokenizer source and pack directory
that the assigned server uses. The Python interpreter must have Strata's
existing `regex` package.

```powershell
$helper = 'worker/test-harness/recall-benchmark/strata-token-offsets.py'
$pin = (& $python -B $helper fingerprint $strataTokenizerSource $pack | ConvertFrom-Json).tokenizer
```

Pass the same fingerprint to both factories in the observer. Supply these
independent receipts from the terminal run when calling `finish`.

- `completed` is true only after the synthetic journey reaches its normal
  terminal state.
- `providerRequests` is the number of main invocation attempts for that run
  from its timing or invocation ledger. A missing attempt or retry receipt
  makes the comparison unknown.
- `firstPackedEstimate` is the sum of `memory_cards`, `memory_procedures`,
  `memory_thoughts` and `memory_learned` in the first main attempt's
  `promptTokensByAdapter`. Use zero only when that receipt is present and has
  none of those sections. This checks observer coverage. It supplies no counts
  to the scorer.
- `memoryToolCalls` counts `memory_search` and `memory_read` rows from
  `tool_calls` for the run. Supply both counts, including explicit zeros.
  A completed tool that never reached the provider makes the case missing.

```js
import { createK08EvidenceCapture } from './k08-evidence-capture.mjs'
import { cases } from './k08-evidence-fixture.mjs'
import { createStrataTokenOffsets } from './strata-token-offsets.mjs'

const observeEvidence = createK08EvidenceCapture({
  model, tokenizer: pin, ids: seededSyntheticIds,
  tokenize: createStrataTokenOffsets({ python, source: strataTokenizerSource, pack, tokenizer: pin }),
})
const turn = observeEvidence.start('active') // Use `cases.active.query` for this journey.
turn.observe(forwardedChatBody)
turn.finish({ completed, providerRequests, firstPackedEstimate, memoryToolCalls })

// After both journeys, write only the returned oracle and capture as local JSON.
const { oracle, capture } = observeEvidence.result()
```

The observer accepts the checked-in synthetic bodies in the current thought
section, plain `memory_search` results and whole `memory_read` results. It
returns a missing turn on new formats, an unregistered body, an unknown
placement, an incomplete delivery ledger or unresolvable token ownership.
The ledger contains placement IDs, token ranges and fixed status text. It omits
request bodies, user messages, reasoning, tool arguments, tool-call IDs and
credentials. Disable any old raw request capture when using this observer.
Send neither whole request bodies nor unregistered tool results to the
tokenizer. The local bridge tokenizes one full message-content string at a time
and verifies that token bytes concatenate to those exact UTF-8 bytes. This
boundary includes the rendered memory heading, IDs and tool wrapper content.
Server chat-template and HTTP framing are outside the measured payload.

## Maxis component control

On Maxis, the renderer from the built worker at `b2c948a0b8` exercised the same
`memory-budget.ts` source blob as `8af0e3da57`. The control used the actual
240-token budget packer and the Qwen4-35B-A3B-UD-Q4_K_M tokenizer pack
identified by Strata PR 7774's saved profile. The content tokenizer fingerprint
was `strata-content:utf8:sha256:88387f540fe6eaf68da78b46ef4ecd530ca9de47aba19398f40475c1e3dd10f5`.
This identifies the offline component environment. A reserved native run
still needs its own matching serving-profile and tokenizer receipt.

| Packed case | Required | Useful optional | Irrelevant | Redundant | Harmful | Evidence | Overhead | Total | Avoidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 6 May, exception active | 27 | 19 | 11 | 0 | 12 | 69 | 221 | 290 | 23 (33.33%) |
| 8 May, exception expired | 8 | 38 | 11 | 0 | 12 | 69 | 221 | 290 | 23 (33.33%) |

The control supplied each case with the same five ranked inputs. The packer
selected all five. This is a measurement of the rendered packed component.
The matched deterministic control separately exercises new deliberate reads
and replays of both search and exact reads using a UTF-8 byte tokenizer.
Live retrieval, model selection, the original K08 artifact and native
whole-turn G4 remain unmeasured by these controls.

Reproduce the packed control using the built worker's
`dist/run/execute/memory-budget.js` from the revision under test and the pinned
local tokenizer.

```powershell
node worker/test-harness/recall-benchmark/measure-k08-packed-fixture.mjs `
  $renderer 'Qwen4-35B-A3B-UD-Q4_K_M' $python $strataTokenizerSource $pack $pin
```

Run the deterministic scorer and capture controls with:

    node --test worker/test-harness/recall-benchmark/evidence-tokens.test.mjs worker/test-harness/recall-benchmark/k08-evidence-capture.test.mjs
