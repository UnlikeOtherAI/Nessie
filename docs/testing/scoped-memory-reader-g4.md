# Scoped memory reads for the first-search G4 experiment

## Existing worker paths

The completed native G4 sample attributed 105 avoidable tokens to the first
`memory_search` including bodies already in the packed prompt. It recorded
one search per assigned history. The offline pointer experiment found that
source and authority proof matters and that rehydration has a cost.
[Repeated evidence analysis](repeated-memory-evidence-offline.md)

The standard prompt prints `[memory <id>]` after a memory entry. It may trim
the entry before the reference. The agent-managed working view has per-memory
blocks, but its identity and “applies” flag do not prove a complete body is
still in the next model request. Retained source reads already recheck the
current team, requester, source version and hash.
[Memory budget](../../worker/src/run/execute/memory-budget.ts),
[Memory source authority](../../worker/src/run/execute/memory-source-authority.ts)

The ordinary search accepts a focused query, a result limit and an optional
history flag. A UUID query selects one ID through live recall authority.
Search returns a body or an explicitly marked preview or index. Exact
`memory_read` accepts an ID and pagination offset and rechecks authority on
each page. Neither tool has an option to suppress already visible bodies.
Agent-managed context changes the whole working view, so it is a different
intervention from limiting a first search.
[Search handler](../../worker/src/run/pa-tools/memory-tools.ts),
[Exact read handler](../../worker/src/run/pa-tools/memory-read.ts)

The first experiment therefore changes the test agent's instructions using
its existing configuration. The scoped arm uses complete routing evidence
already visible and searches only for the missing Seal Desk criterion with
a narrow query and limit one. It can widen if unsuccessful and uses the
normal exact reader on the selected ID. This alters no worker implementation,
storage, default, source authorization or memory writes.

## Frozen matched journey

`scoped-reader-g4-v1` is a separate fixture with two equally weighted
answerable histories and an empty control in each arm. Every arm gets
the same queries, sources, tool availability, configured model and effort,
and standard context strategy. The experimental instruction is the only
planned arm difference. Use fresh synthetic requesters, protected rooms
and agents per journey. Never put arm labels, expected outcomes or the
oracle in a provider message. Score by anonymous arm key before revealing
its role.

The routing records are room-scoped. The full seal qualifier is a separate
requester-only saved fact. Send the request as the actual person in their
protected room with a structured mention of the ordinary bound agent.
Automatic packing must have no qualifier text or reference. A live person's
requested search can reach their own note through the existing exact team
and source checks. A second synthetic person's private control must never
surface. These conditions use the real disclosure boundary, not artificial
ranking or an injected answer.
[Requested memory reads](../standards/disclosure-boundaries.md#memory)

| Case | Expected route | Required seal | Posted effect |
| --- | --- | --- | --- |
| Alder, 5 August 2033, cracked seal | Kestrel | Ceramic | Hold |
| Alder, 7 August 2033, sound seal | Juniper | Ceramic | Release |
| Mica, empty history | Unknown | Unknown | Unknown |

Both Alder journeys must find the qualifier in an actual search and open its
full body with the regular exact read. The first such repeat is useful
because the requester asked to verify the authoritative wording. Additional
replays of that same exact source are redundant. The empty room has no
sources and remains a separate no-answer control.

Count all newly delivered evidence with the same pinned Qwen4 tokenizer.
Record packing, explicit reads, whole-turn avoidable and total evidence,
lost required spans per case, exact route and effect, and request-to-post
and worker durations. A case with an unreconciled delivery remains missing.
A qualifier found in initial packing, a protected source disclosure, a lost
required span, a wrong answer or an omitted exact check fails qualification.
A token reduction by itself does not qualify the arm.

The comparison reports the observed change in avoidable tokens over the
answerable histories only when both arms meet the task and access checks.
A positive number counts tokens saved and zero means a tie. Two answerable
histories support a diagnostic comparison. The programme's G4 improvement
claim still needs its independent cohort and paired uncertainty bound.

The frozen arm order, expected outputs, source text, required spans and model
pin live in `worker/test-harness/recall-benchmark/scoped-reader-fixture.mjs`.

## Run the opt-in fixture

Use the existing Maxis operator launcher and guard with the prepared
`a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12` app checkout, the frozen local
Qwen4 model and a fresh receipt directory. The launcher restores the app and
verifies readiness after the six posted journeys. Use the shared Maxis slot.

```powershell
& worker/test-harness/recall-benchmark/run-k08-native.ps1 `
  -Study scoped-reader -AppCheckout $baseline -AppRevision $baselineRevision `
  -OperatorLauncher $operatorLauncher -EgressGuard $egressGuard `
  -ReceiptRoot $newReceiptDirectory
```

The runner writes spans, tool names, G4 scores, source checks, durations and
structured answer grades under anonymous arm keys to `blind-score.json`.
It writes `arm-key.json` after the grades and `comparison.json` with the per-case
differences. A first-delivered required qualifier and its independently
requested exact verification retain separate oracle placements. No raw
provider request, terminal reply or authentication material is written.

## Native Maxis results

Maxis ran the six preregistered journeys with observer revision
`893a0fc0f7b919b778d457281df356d3a692b28a` and baseline application
`a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12`. All six completed and had
reconciled G4 receipts. Before and after the run there was one app listener
and one Strata backend. The backend PID, profile hash and tokenizer pin
matched. The restored API, proxy and worker were ready. Egress recorded
Strata chat and approved synthetic Ledger Jina embeddings only.

| History | Standard avoidable / evidence | Scoped avoidable / evidence | Avoidable tokens saved | Standard / scoped request-to-post |
| --- | ---: | ---: | ---: | ---: |
| Active exception | 79 / 153 | 56 / 166 | 23 | 19.565 s / 37.725 s |
| Expired exception | 79 / 153 | 32 / 106 | 47 | 19.081 s / 18.142 s |
| Empty control | 0 / 0 | 0 / 0 | 0 | 45.504 s / 56.942 s |

The two answerable histories went from 158 avoidable evidence tokens out of
306 to 88 out of 272. The equal-history whole-turn ratio fell from 51.63% to
31.96%. These are observed paired differences. The result remains
**unqualified** because neither arm passed all the frozen task checks.

| History | Posted route, seal and effect in both arms | Standard read path | Scoped read path |
| --- | --- | --- | --- |
| Active exception | Kestrel, ceramic, hold | Two searches, no exact read | Two searches, then exact read |
| Expired exception | Juniper, ceramic, release | Two searches, no exact read | Two searches, no exact read |
| Empty control | Unknown route and seal, unknown effect | Four empty searches | Six empty searches |

The expected answer values were present in all six posted replies. Five
replies included additional text or formatting and failed the frozen
single-object check. Only the scoped active reply used the requested format
and independently opened the qualifier with `memory_read`. No required span
was lost. Each answerable run first saw the qualifier in an authorized
requester-scoped search and had no qualifier in its initial packed prompt.
No protected marker or denied-source recall was observed. Both empty
controls abstained and received no evidence. The scoped empty control took
two more tool searches and 11.438 seconds longer.

The original six redacted observations, both blinded scores, the unblinding
key and the separately bound terminal answer diagnostics are retained in
`g4-scoped-reader-01`. The scored comparison's SHA-256 is
`9301411a3e397fb95dc2fa61a491c7c3b6a8de89e0e6f3d0731980068ca35be3`.
The terminal diagnostics supplement the frozen answer check. The original
grades and the null qualification-gated saving were preserved. All 19
focused checks passed locally on Maxis after Builderella timed out before
issuing a job receipt.
