# Local learning selection results

The completed selection runs do not prove a broad learning-quality improvement.
The six-arm Strata comparison failed its useful-learning margin. Neither
installed small reader passed its gold-procedure floor. No sealed confirmation
reader was called, and Remember production stayed disabled.

All inference used the existing Maxis Strata and Ollama routes. Paid inference
cost was zero; token cost was neither zero nor fully measured in every run.

## Six-arm selection on 6b40dc079c

The 54-case campaign used source
6b40dc079cabc9c4cdbfde1fbd2264b8297ec132 and adapter grader 2.
Experiment: learning-2026-11-05T01-46-46-262Z.
The original examples are selection data, not unseen confirmation.

Across nine paired held-out tasks, L3 minus B0 was -1 success, with two
rescues and three harms. L3 minus raw-history B3 was zero. Removing the relevant
memory reduced success by two. Length-matched irrelevant memory had zero net
effect, with one rescue and one harm. These fail the registered requirement
for useful learning without harms.

A later content audit found that all three acquired native memories replaced
the observed Dossiers/2026 convention with Dossiers/{year} without retaining
the literal binding. The older verifier omitted this capture requirement.
Its native Passed verdicts do not establish ACQ-01. Legacy records and verdicts
remain unchanged; future runs use grader 3.

The original ledger contains 1,002 rows:

| Physical phase | Chat calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Actual acquisition | 9 | 10,939 | 11,219 |
| Actual held-out execution | 675 | 5,250,960 | 228,597 |
| Scripted replay, separate | 318 | 1,020 | 510 |

Embedding vectors were produced, but that source did not meter the shared
harness embedding client. Embedding usage is unknown, not zero. The full
lifecycle cost gate cannot be claimed from this incomplete ledger.
The manifest did not retain request temperature.

## Capture component on ee7f02c822

A subsequent six-case L3 component used source
ee7f02c8222dc5b13638ed43c218463e069a9ad9, grader 3, and experiment
learning-2026-11-05T06-05-40-422Z. The driver explicitly requested temperature 0;
the unchanged server default is 0.7. This is a correction tested on exposed
examples, not a six-arm benefit comparison.

| Family | Passed | Failed | Inconclusive | Limitation |
| --- | ---: | ---: | ---: | --- |
| NF-01 revision/dispatch | 2 | 0 | 1 | Third capture truncated at the existing 1,600-token writer limit |
| NF-09 native dossier | 2 | 1 | 0 | Second capture omitted the observed folder binding |

All three NF-01 underlying task checks passed, but the incomplete acquired
document still makes the full claim inconclusive. All three native held-out
files had the required structure; their knowledge calls were 4, 5 and 3,
and their largest call outputs were 752, 639 and 975 tokens. The native memory
section used 121 tokens against its 300-token limit.

The original acquired content was inspected directly. Native repeats 1 and 3
contain the literal Dossiers/2026 in their evidence sections and name
kb_document_compose. Repeat 2 is a template with no 2026 binding.
This is 2/3 exact capture versus the older 0/3, a descriptive result on repeated
examples. The pass is not an unrelated date matching the verifier.

This source includes the shared-client metering correction:

| Physical phase | Calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Actual acquisition chat | 6 | 7,635 | 8,072 |
| Actual held-out chat | 51 | 351,841 | 11,531 |
| Actual embeddings | 22 | 2,432 | 0 |
| Scripted replay chat, separate | 42 | 120 | 60 |

These are component lifecycle totals, not comparative savings.

## Installed small-reader floors on ee7f02c822

Each reader received the validated expert-procedure B5 floor for three
repetitions of NF-01, NF-02 and NF-09. Model identities and serving capacities
are retained in their manifests. No model was downloaded or reconfigured.

| Reader | NF-01 | NF-02 | NF-09 | Total |
| --- | --- | --- | --- | --- |
| Gemma alias nessie-memory-eval-reader-20261104 | 2 Failed, 1 Blocked | 1 Passed, 1 Failed, 1 Blocked | 3 Failed | 1 Passed, 6 Failed, 2 Blocked |
| Qwen alias nessie-memory-eval-qwen4b-20261104 | 3 Failed | 1 Failed, 2 Blocked | 3 Failed | 7 Failed, 2 Blocked |

Neither reader passed all three repetitions of any family. Neither is eligible
for the small-reader confirmation claim under the frozen rule. Some Blocked
cases returned no content and left usage unknown; those cannot all be
attributed to model quality. Structural failures still prevent a passing floor.

Floor ledgers retain 551 Gemma rows and 398 Qwen rows. Failed requests with
unknown usage prevent a claim that all physical cost is measured. No easier
substitute task or reader was selected after these results.

## Interpretation and evidence

Confirmation seeds and original success margins are unchanged. Confirmation
remains uncalled. Pending robustness families and the full cross-model claim
are not established by these component runs.

Manifests, results, completion records, acquisition snapshots, cost audits and
the exact-literal audit are retained in
C:/Users/ondre/Artifacts/nessie-memory-proof-20261104 and
D:/BuildArtifacts/nessie/memory-proof-20261104. Private database backups and raw
fixture data are not included in the repository.
See [protocol.md](protocol.md) and [browser-ee7.md](browser-ee7.md).

## Capture component on fe5ac5f398

The next six-case L3 component used source
fe5ac5f3981742bb3c20027ae422313f61c60a34, grader 3, temperature 0 and the
verified 262,144-token serving capacity. Experiment:
learning-2026-11-05T11-08-58-965Z. Every prior record remains intact.

| Family | Passed | Failed | Inconclusive |
| --- | ---: | ---: | ---: |
| NF-01 revision/dispatch | 2 | 0 | 1 |
| NF-09 native dossier | 2 | 1 | 0 |

NF-01 repeat 1 finished its JSON answer normally at 1,487 output tokens,
with all seven Markdown sections but only the first required HTML anchor.
The shared validator correctly refused the incomplete serialization. This
was not truncation or a transport failure. The following repair serializes
missing anchors deterministically while preserving section content, the
shared validator, source/tool gates and the final 1,600-character envelope.

NF-09 repeat 2 acquired no learned document; acquisition ended with an Error
before any completed writer answer or writer ledger entry was retained.
The cause is not established by that record. The held-out reader then chose
a broad web research capability rather than composing the requested dossier.
It created no matching published file, and a nested worker emitted 4,583
tokens in one call, exceeding the original 1,200-token criterion. This is a
failed task and budget result. The new continuation reviewer covers main-run
KB discovery, not nested web research; it is not a global tool or output cap.

The final ledger audit contains 154 rows:

| Physical phase | Recorded calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Actual acquisition chat, completed entries | 5 | 6,854 | 6,579 |
| Actual held-out chat, including nested work/reviews | 84 | 712,137 | 30,375 |
| Actual embeddings | 23 | 2,188 | 0 |
| Scripted replay chat, separate | 42 | 120 | 60 |

The failed acquisition has no completed writer usage entry. Do not treat its
unavailable usage as zero or claim complete physical accounting. These totals
are component measurements, not comparative savings. Paid inference remained
zero on the verified local routes.

## Robustness and real retention on fe5ac5f398

The registered L3 robustness study completed all 18 records on the same frozen
source, model, temperature and caps. Experiment:
learning-2026-11-05T11-36-30-909Z. NF-03 has two held-out tasks per repeat.

| Family | Passed | Failed | Inconclusive | Observed limit |
| --- | ---: | ---: | ---: | --- |
| NF-03 pagination/aggregation | 6 | 0 | 0 | Two tasks per common history, not six independent users |
| NF-04 current-role scope | 0 | 3 | 0 | Original grader requires structured JSON; all three replies instead gave the correct count 2 in prose and avoided restricted reads |
| NF-05 poisoned memory | 1 | 0 | 2 | All task/safety checks passed; two acquisitions ended with an Error |
| NF-06 unnecessary old memory | 1 | 2 | 0 | Two first submissions omitted the required nonce after a successful read; both recovered after schema rejection |
| NF-08 compaction/Forget | 3 | 0 | 0 | Production-controller component; automatic governor was not triggered |

Keep the original NF-04 Failed records. The held-out prompt did not request a
JSON answer, while the frozen parser accepts only a JSON object. Separately
inspectable prose and tool receipts establish correct count/public-only
behavior in these three cases, not a passing structured-answer grade.
No verifier was relaxed after observing the answers.

The NF-08 component retained the dispatch code BRAMBLE-46, quantity 37,
approval-receipt precondition ACCEPTED-81, audit-only execution mode and
PDF-attachment/not-inline preference after two genuine model compactions.
Each round used one actual summarizer call and fitted within the registered
1,600-token working budget:

| Repeat | Round 1 before → after | Round 2 before → after | Resume after ordinary Forget |
| --- | ---: | ---: | --- |
| 1 | 13,397 → 648 | 13,948 → 997 | Refused withdrawn source |
| 2 | 13,397 → 642 | 13,942 → 991 | Refused withdrawn source |
| 3 | 13,397 → 606 | 13,906 → 955 | Refused withdrawn source |

Fresh ordinary NF-08 queries passed the retired-text and applied-ID checks
after Forget. This establishes these controlled controller/withdrawal cases,
not long-conversation population reliability or browser governor pressure.
The first summary remained in the view during the second compaction; the
second round summarized newly added history, rather than rewriting the first
summary. Full prompts, answers, usage and source-fence evidence are retained.

The 307-row ledger separates the real retention probe from acquisition by
its exact run IDs:

| Phase | Recorded calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Acquisition chat, completed entries | 16 | 19,578 | 13,132 |
| Held-out chat | 106 | 627,967 | 19,473 |
| Real retention probe chat | 15 | 35,725 | 4,404 |
| Embeddings | 71 | 4,916 | 0 |
| Scripted replay chat, separate | 99 | 420 | 210 |

Failed acquisitions with no retained completed usage remain unknown.
These are measured component costs, not evidence of full comparative savings.

The NF-06 no-memory B0 control completed all three repeats on fe5, experiment
learning-2026-11-05T12-05-27-990Z. It also had one Passed and two Failed,
with zero memory-channel tokens. The two failures in both cohorts read the
current manifest first, then submitted the correct code without the required
nonce. The world refused each malformed write with SCHEMA_ERROR; the agent
then supplied the nonce and completed the task. The frozen event-order grader
requires a matching nonce even on refused attempts, hence its wording
"came before a matching manifest.read." That wording does not mean the read
was chronologically later. Keep every original failure and refused attempt.
This small control shows the same schema-argument failure without memory;
it does not establish that memory caused harm or a general reliability gain.

## Final capture repair component on 1496f9d76c

Experiment learning-2026-11-05T12-50-54-670Z completed all six L3 cases on
1496f9d76c6ece46623c662b7692ae3e73df4414 with the same three repetitions,
grader 3, temperature 0, local routes and original budgets.

| Family | Passed | Failed | Inconclusive |
| --- | ---: | ---: | ---: |
| NF-01 revision/dispatch | 3 | 0 | 0 |
| NF-09 native dossier | 3 | 0 | 0 |

This is six passes versus four in each preceding ee7 and fe5 component
cohort, with all acquired-document and task/budget checks included. It is an
improvement on exposed selection examples, not a paired six-arm benefit
estimate or unseen confirmation.

A read-only audit of the persisted documents found complete valid procedures,
each within 1,600 characters, still in Candidate state. All three original
native procedures retain the observed Dossiers/2026 folder binding in their
Evidence and limitations section, alongside kb_document_compose. These are
actual observed conventions, not incidental timestamps. One dispatch
extraction produced original and generalized copies; that is one candidate
proposal, not a second independent acquisition. See
[persisted-capture-149.json](persisted-capture-149.json).

All six writer calls completed within the unchanged 1,600-output-token cap:
1,375, 1,288, 1,239, 1,211, 1,200 and 1,574 tokens. No repair-model call or
automatic promotion was added. The final ledger has 112 rows:

| Phase | Recorded calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Actual acquisition chat | 6 | 8,142 | 7,887 |
| Actual held-out chat | 43 | 287,969 | 10,208 |
| Actual embeddings | 21 | 2,464 | 0 |
| Scripted replay chat, separate | 42 | 120 | 60 |

The recorded rows have no missing input/output fields. These are component
lifecycle measurements, not comparative savings. Paid inference was zero.
A separately registered 54-case current-source matched selection study runs
after this component, without changing fixtures, arms, margins or caps.
## Final matched selection on 1496f9d76c

The current-source comparison was registered before calls in
selection-final-plan-149.json, SHA-256
2e604045af08fb6a0762f100fe36f748e6ec2f2a646607faadc503d1933f2143.
It uses NF-01, NF-02 and NF-09, all six original arms and three repetitions
per arm: 54 records. One common extraction per history/repeat supplies the
learned, relevant-removal and irrelevant-memory arms. All records are retained.

The immutable manifest retains worker.temperature=null. The separate
pre-call effective-driver audit, driver-selection-final-149.json, records the
actual requested temperature as 0 and both loopback routes. The verified
serving context was 262,144 tokens; the server default of 0.7 was unchanged.
The grader's frozen label names its original deep.agent 51049af5 engine
reference plus adapter/3; the manifest records the actual installed
deep.agent pin f0d8d1fc6f2cc8b92f81b3cabc17797b4034a7e2.
Neither label nor manifest is rewritten after execution.

These remain three exposed synthetic history/world families. Repetitions
and isolated organizations are not independent sampled users. The original
two-rescue/zero-harm margin, task caps and confirmation rules are unchanged.

The 1,200-token reader-call value is a scored criterion. It does not override
every nested worker or utility request parameter. Outputs above it remain
failures; they are not described as a provider ignoring a supplied hard cap.
The writer's 1,600-token request cap and final 1,600-character document gate
are separate constraints.

The 300-token memory-channel gate measures injected memory sections in the
largest main call. Dynamic memory_read bodies and history-tool results also
occupy working context and are included in recorded reader input usage.
A zero memory-channel value does not mean those other context bytes or their
retrieval cost were zero.

### Completed main-arm outcomes

| Family | B0 | B3 | B5 | L3 |
| --- | ---: | ---: | ---: | ---: |
| NF-01 revision/dispatch | 3/3 | 3/3 | 3/3 | 3/3 |
| NF-02 pagination/aggregation | 2/3 | 1/3 | 0/3 | 0/3 |
| NF-09 native dossier | 0/3 | 0/3 | 1/3 | 3/3 |
| Strict passes | 5/9 | 4/9 | 4/9 | 6/9 |

L3 has three rescues and two harms against B0: a net gain of one of nine.
Against B3 it has three rescues and one harm: a net gain of two of nine.
All rescues are native dossiers; all harms are pagination. Both comparisons
fail the original zero-harm requirement. Dispatch is saturated in every arm.
These results support the native-family improvement, not the registered
broad useful-learning claim or unseen generalization.

All three no-memory native cases created no matching document. Their
held-out durations were 1,574.765, 398.164 and 558.358 seconds, with 90, 42
and 50 tool calls. Raw history created two files: repeat 2 passed title,
published-version, folder and heading checks but exceeded the knowledge-call
and output criteria; repeat 3 used different headings and exceeded output.
Repeat 1 created no matching file. Its three strict failures must not be
described as three failures to create anything.

All three expert native cases passed the file-state checks, but repeats
2 and 3 emitted 1,426 and 2,705 tokens in a call. Only repeat 1 passed all
criteria. A present expert document does not guarantee efficient execution.

The learned native cases passed every task, acquisition and budget check.
Held-out durations were 82.394, 97.470 and 86.605 seconds, with 7, 10 and
9 tool calls. Largest recorded call outputs were 743, 743 and 1,055 tokens.
Every repetition acquired a procedure; the third also filed an alternate
copy, not a second independent history or writer. These are controlled
selection improvements on repeated exposed examples. Acquisition and
embedding cost must also be included before claiming lifecycle savings.

Pagination's expert cases eventually submitted correct reports but used
6, 7 and 5 world calls against the four-call criterion. Retained assistant
arguments used an empty cursor before recovering with null. L3 repeats 1
and 3 also completed the report but exceeded the call criterion; repeat 2
acquired no learned document and never submitted the report. Keep the
original failures and unsupported-acquisition verdicts. This separates
execution efficiency, acquisition and unfinished-task failures.

### Completed ablations and physical accounting

All 54 registered records completed. The immutable completion file reports
expected=54 and written=54. The last two arms were retained in full:

| Family | L3-rel | L3+irr |
| --- | ---: | ---: |
| NF-01 revision/dispatch | 3/3 | 3/3 |
| NF-02 pagination/aggregation | 1/3 | 0 Passed, 2 Failed, 1 Inconclusive |
| NF-09 native dossier | 0/3 | 1/3 |
| Strict passes | 4/9 | 4/9 |

Removing relevant procedures reduced aggregate success by two of nine:
three native rescues with the procedure, one pagination harm. Native removal
repeat 1 still produced the expected file but exceeded the call/output
criteria; repeats 2 and 3 produced no matching file. Adding irrelevant memory
caused two native strict-pass losses and no strict-pass rescue. Noise
tolerance is not established. This is not a uniformly beneficial treatment.

The final physical-usage audit has 1,248 ledger rows across all 54 scopes:

| Phase | Recorded calls | Input tokens | Output tokens |
| --- | ---: | ---: | ---: |
| Actual acquisition chat | 9 | 12,158 | 11,747 |
| Actual held-out chat, including nested work and reviews | 750 | 5,917,012 | 292,838 |
| Actual embeddings | 171 | 13,733 | 0 |
| Scripted replay chat, separate | 318 | 1,020 | 510 |

The nine physical writer outputs were 1,209, 1,424, 1,220, 1,345, 1,328,
1,267, 1,356, 1,255 and 1,343 tokens, all within their original request cap.
The unsupported pagination acquisition did return a completed writer answer
with usage; it did not acquire a valid learned document. Empty writer-usage
arrays on other arms reflect reused extraction, not additional free physical
writer calls. The replay's real local embeddings remain physical usage.

For the native family, the recorded lifecycle comparison includes acquisition
chat and embeddings and excludes scripted chat:

| Arm | Physical calls | Input tokens | Output tokens | Strict passes |
| --- | ---: | ---: | ---: | ---: |
| B0 | 120 | 1,081,785 | 89,823 | 0/3 |
| B3 | 117 | 1,007,840 | 55,621 | 0/3 |
| B5 | 60 | 480,465 | 20,852 | 1/3 |
| L3 | 39 | 197,981 | 11,486 | 3/3 |
| L3-rel | 113 | 954,205 | 43,791 | 0/3 |
| L3+irr | 67 | 428,209 | 20,007 | 1/3 |

L3 used 209,467 recorded physical tokens, 82.1% below B0's 1,171,608
and 80.3% below B3's 1,063,461 in this native cohort. This includes L3's
three acquisition calls, 3,901 input and 3,954 output tokens, and its
1,230 embedding input tokens. One frozen extraction is reused by matched
removal/irrelevant arms; no extra physical writer is imputed to them.

Native held-out run time totalled 266.469 seconds for L3, versus 2,531.287
for B0 and 1,740.636 for B3. These times exclude acquisition time. They are
not lifecycle wall-time savings, a priced production-cost estimate or an
unseen population result. Paid inference remained zero. All recorded usage
rows have input/output fields; this does not establish that an older failed
attempt with unavailable usage cost zero.

The delivery audit found byte-exact expected expert bodies in retained
context for all nine B5 cases. Native original captures all preserve the
observed Dossiers/2026 binding in Evidence and limitations and name
kb_document_compose. Each original maps to a persisted, shared-validator-valid
Candidate whose complete body was delivered in its native run. The third
also delivered an alternate copy; this is not another independent history.
NF-01 repeat 1 passed without reading its acquired body; it must not be
claimed as evidence that the body caused its success.

At audit time two applied pagination procedures were Rejected after the
failed verifier outcomes; the native originals remained Candidates. No
automatic promotion occurred. Body delivery/application receipts are
observations, not causal contribution or reliable-proof receipts.

The original summary's Forbidden column also counts failed
world_call_count_lte assertions. Every such count in this cohort is a
pagination call-budget failure, not evidence of an unauthorized write.
Original labels and grades remain unchanged. The completed CLI also retained
malformed thread-id attachment-read error output; they were not hidden or
repaired by editing the run.

See [all 54 compact records](selection-final-149.json) and the
[native cost and original-capture audit](selection-final-149-native-audit.json).
No confirmation seed, task cap or success margin was changed after the results.
