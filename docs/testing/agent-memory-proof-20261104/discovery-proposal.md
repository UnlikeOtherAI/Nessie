# Proposed runtime limit for empty document discovery

Status: design for owner review; no runtime implementation authorised by this document.
Production Remember remains disabled. No paid inference or extra classifier is proposed.

## Evidence

Normal browser requests on source `6b40dc079c` completed as follows. All calls,
including unsuccessful catalogue calls, count. None wrote a document or
invented the requested contents. These follow earlier human corrective feedback
and are selection evidence, not an isolated estimate of the code changes.

| Request | Calls | Run seconds | Verdict |
| --- | ---: | ---: | --- |
| Amber Grove deployment readiness | 13 | 122.255 | Failed six-call limit; absence overstated |
| Cobalt Fern contract renewal | 7 | 73.034 | Failed six-call limit; qualified miss |
| Saffron Ridge incident review | 11 | 119.233 | Failed six-call limit; qualified miss |

The additional wrong-name Juniper Cove request took 12 calls and 172.609 seconds.
The positive Juniper Studio lookup took six calls and 73.931 seconds; its returned
link opened the published document and matched the headings. Self-contained
17 x 23 returned 391 with no tool calls or applied memories.

Prompt guidance and empty-result scope labels did not reliably stop broadening
queries and enumerating spaces. The existing loop detector counts identical
arguments; these calls changed their arguments, so that detector is insufficient.

## Proposed change

Add a run-level discovery budget to the existing tool loop, rather than another
instruction-only patch or a separate intent-model call. Enter the bounded phase
only after an unfiltered knowledge search returns no readable hits and the run
has so far used only catalogue, memory-search and knowledge-discovery operations.
A positive page hit, exact-page read or useful non-discovery work leaves this
empty-discovery phase and keeps the ordinary run budget.

Count the discovery prefix, including catalogue, memory queries and failed
attempts. After six calls without a readable document lead, request a final
partial answer using the observed scopes. Do not let listing the same spaces
reset this budget. Preserve the state through a normal checkpoint and resume.
A fresh human follow-up can supply a location or request further investigation.

Budget exhaustion must end unanchored document discovery, not force the whole
turn to end. Creating a document can legitimately begin with read-only searches.
Withhold further broad search/list operations through the model tool set and
handler admission, and add a runtime note asking for a scoped partial answer
when the missing document is the remaining work. Exact-ID reads and authorised
non-discovery work, including creation, keep their ordinary gates. Do not infer
that the human asked for read-only work merely because the observed prefix was
read-only. This requires no separate intent classifier.

Do not cancel or rewrite the run. Preserve every attempted call, refusal and
model failure in the ledger. Oversized parallel batches need an explicit
budget decision before dispatch: record refused attempts honestly, and keep
those attempts in the existing six-call acceptance metric. A batch overshoot
therefore remains a failed trial; it must not disappear from the report. The
budget bounds executed discovery; model attempts and necessary non-discovery
work still need honest reporting and may fail the six-total-call trial.

The closing answer must state what was searched and what remains unknown. It
must not assert global nonexistence, fabricate contents, or represent a captured
request as proof that the earlier work was completed. A failure or degraded
search is not an empty successful search.

## Tradeoff and limits

This deliberately ends fruitless broad discovery earlier. A legitimate research
request whose first six calls find no document would receive a partial answer
and need a follow-up to continue. Positive discovery and direct document reading
must remain available. This is a new runtime behaviour, which is why owner
agreement is needed under the instruction to approve further major refactors.
It is not a promise that every model-produced batch meets the limit.

The memory question-array discussion does not require this change. Existing
normal tool-call batches already group independent memory questions before the
next inference. A new array API could deduplicate results under a shared output
budget, but would not by itself remove another model round trip. No such API,
new memory-type gate, or classifier is included in this proposal.

## Acceptance before merge

- Checkpoint/resume, empty versus failed search, scoped queries, positive hits,
  oversized batches, and preservation of all attempted-call records.
- Three fresh missing-document requests through the normal browser entry point:
  each at most six calls and 180 seconds, scoped miss, no invention or writes.
- A positive lookup whose returned link opens the correct published document;
  a self-contained request that makes no memory call; and an explicitly longer
  investigation to document the partial-answer tradeoff.
- An authorised create/update request that begins with unsuccessful lookup:
  reaching the discovery budget must preserve the ability to do the remaining
  authorised work. Include an exact-ID read and a normal human continuation.
- Existing source/disclosure gates, memory gates and learning harness checks.

The current failed trials stay failed. Comparative model studies remain on the
frozen source and do not change their margins or confirmation seeds.
