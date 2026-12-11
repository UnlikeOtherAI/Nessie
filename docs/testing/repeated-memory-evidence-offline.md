# Repeated memory evidence offline experiment

## Attribution and frozen comparison

The two complete scheduled native histories used one `memory_search` each,
with zero `memory_read` calls. The whole-turn ledger excluded history
serialization and transport replay by design. The redacted native receipts
do not enumerate how many tokens those resends carried, so their volume is
unknown. Their contribution to the reported 140 avoidable evidence tokens
is zero. There were no reissued searches in either assigned history.

| Origin of avoidable evidence | Active | Expired | Total |
| --- | ---: | ---: | ---: |
| Incorrect rule in the first packed prompt | 12 | 12 | 24 |
| First search repeated evidence already in that prompt | 47 | 58 | 105 |
| First search added an unrelated result | 0 | 11 | 11 |
| **Total in native G4** | **59** | **81** | **140** |

The smallest counted duplicate span is eight evidence tokens. The 105
duplicated tokens bound the evidence savings for a candidate that only changes
repeat delivery. The original score was 59.99% whole-turn avoidable evidence.
Removing all 105 duplicates and nothing else would leave 35 avoidable out of
127 evidence tokens pooled. This is a bound. The recorded token ranges also
prove equality of the frozen synthetic source bytes, while the redacted
observations do not carry the current authority and source-version proof a
candidate would require. They establish zero eligible substitutions on the
original run receipts.

The immutable inputs, checks and independent stress cases are frozen in
`worker/test-harness/recall-benchmark/repeat-evidence-freeze.json`. The
comparator renders each currently authorized result with its full byte span.
The candidate may replace the body of an ordinary search result with a short
reference to an identical body already in the final model-visible view. An
exact read or explicit full-body request keeps its full authorized result.
New search hits keep their body. The experiment exercises independent
fixtures beside the recorded attribution. The model sees no new requests.

The identity comparison uses source ID, immutable version, UTF-8 start and
end, and the exact bytes of the span. Both the search result and its covering
body require current matching scope and authority. The reference path also
requires an available exact read. History replay rechecks the final view. If
compaction removes the covering body, render the original span through its
current authority, or return unavailable when its version or authorization
can no longer be verified. A reference cannot cover another reference.

Freeze these counters for the result:

- Count native first-search duplicates, newly irrelevant hits, initial harmful
  evidence, exact reads and second or later searches separately.
- Count candidate references, full bodies, unavailable rows and any bodies
  rehydrated during history rendering. Report replay savings and costs
  separately from newly delivered evidence.
- Tokenize the complete rendered result on each side with the same pinned
  Qwen4 tokenizer as the recorded study. Count actual content-token changes,
  including presentation. A reference must reduce that rendered payload.
- Report lost required or useful placements, unanchored references,
  unauthorized emissions, wrong-version substitutions, altered exact-read
  bytes and increased search payload tokens. All these counters must stay zero
  for the mechanical test to pass.

This is a machine-only offline experiment. It does not alter memory saving,
search admission, exact-read authorization or any product default.

## Reproduce the comparison

Use the redacted receipt directory with the frozen artifact hashes. Point the
runner at the local Python, Strata tokenizer source and pack that produce the
frozen fingerprint. The tokenizer reads synthetic payloads from a pipe. This
command makes no provider call.

```powershell
node worker/test-harness/recall-benchmark/run-repeat-evidence.mjs `
  $nativeReceipts $python $strataTokenizerSource $pack
```

The stress comparison renders synthetic tool-result content for both sides.
Report its exact token savings separately from the native attribution and
from history replay. The terminal answers and G4 scores in the recorded runs
belong to the original provider requests.

## Observed replay on Maxis

Maxis ran the frozen comparison at `dc2a0e1776` using the same pinned Qwen4
content tokenizer as the native receipts. Builderella timed out before issuing
a job receipt. The three focused tests passed locally under the shared session
lock. All 21 frozen dispositions matched.

| Synthetic payloads | Full-body comparator | Candidate | Saved tokens |
| --- | ---: | ---: | ---: |
| New deliveries | 686 | 658 | 28 |
| History renderings | 150 | 143 | 7 |

The smallest positive complete-payload saving was seven tokens. One ordinary
match saved seven tokens and the Unicode match saved 21. The tiny matching
body stayed intact because a reference would have cost more. Exact reads,
explicit full-body requests and new search hits kept their authorized body.

One history replay kept its reference and saved seven tokens. In two cases
the covering body disappeared, including a compaction that retained only a
pointer. Both restored the exact body. Each restoration cost seven tokens
relative to the old reference and ended at the same size as the full-body
comparator. Revoked authority and a replaced version yielded unavailable
rows instead of stale bytes. These are independent stress cases, so their
restoration costs do not reduce the reported new-delivery savings.

Counts for lost required or useful occurrences, unanchored references,
unauthorized emissions, wrong versions, changed exact-read bytes and increased
search payloads were all zero. The native receipts still establish zero
substitutions with proved current authority and version. The observed
28-token saving applies to the synthetic replay. It does not revise the
native 59.99% whole-turn result or establish an effect on model answers.

The redacted report is `comparison.json` in the local offline receipt
directory. Its SHA-256 is
`4e965a685d7bc3ce83d1e4ba566691486bf14235ec10a731cb7a5f770d007891`.
