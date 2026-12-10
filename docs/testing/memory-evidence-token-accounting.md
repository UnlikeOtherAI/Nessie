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

For future local synthetic runs, add an opt-in capture at the final prompt
adapter after selection, truncation and serialization, and at the tool-result
adapter when the reader receives a memory result. Emit ordered delivery IDs,
byte ranges for the source memory or evidence span, and explicit whole-turn
completion for both channels. Tokenize the delivered bytes with the pinned
tokenizer before writing the local ledger. Retain the offset counts and stable
synthetic IDs; no raw private context needs to be logged. Current estimates
remain suitable for their existing budget checks.

Run the deterministic controls with:

    node --test worker/test-harness/recall-benchmark/evidence-tokens.test.mjs
