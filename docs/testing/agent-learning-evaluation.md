# Agent learning evaluation

The harness that proves whether an agent got better at later tasks from
earlier ones, against a known floor. It runs research-pack fixtures through
Nessie's real run pipeline, scores them with a sealed verifier, and writes one
result record per held-out task. The plan, arms, fixtures and gates are in
[evals.md](../plans/2026-11-03-agent-learning/evals.md); this page is how to
run it and read what it writes.

Whether the right memory is found at all, and how much noise comes with it as
the store grows, is a separate measurement: the
[memory recall benchmark](memory-recall-benchmark.md).

The harness is machine-only by design: its reports are the surface. A person
reaches what the learning changed through the agent's Memories tab and a run's
Timing section, not through the harness.

## Two tiers

| Tier | Command | Where it runs |
| --- | --- | --- |
| Deterministic and scripted | `DATABASE_URL=… pnpm exec turbo run test:learning --filter=@nessie/worker --concurrency=1` | Locally; the same files run in CI's worker unit and database legs |
| Live model | `pnpm --filter @nessie/worker eval:learning -- --mode live …` | Request-only, never CI |

At `71413fa5ee`, all 56 scripted tests passed on Minis with PostgreSQL 16.16 and locked source dependencies. They covered the ordinary second human turn, an empty extraction, Forget of a saved template, and refusal of an incomplete plan before creating output. In a separate failure control, the fixture lacked permission to insert a project member. The test reported the seed error and exited in 25.3 seconds. The declaration typecheck and the live retrieval comparison require separate receipts. [Test output and environment](https://unlikeotherai.nessie.works/api/attachments/eec3764b-bbbf-48f9-a10c-522883355cb6)

`test:learning` needs a dedicated, migrated database: it seeds an
organisation per arm and drives the real queue tables. Turbo builds the
workspace declarations before the harness typecheck.

## What one evaluation does

For every (fixture, arm, repeat, held-out task) the harness:

1. Seeds an isolated organisation with `pipeline.ts`' `seedScope`: one team,
   one room, one person, one team agent bound to the room. The arm's builtin
   policy decides which memory and history tools the agent holds.
2. Installs the fixture world as an MCP connector: a private catalogue entry, a
   team instance whose tools need an explicit grant, a registry row per world
   tool, and the agent's grant through the ordinary grant writer. Calls reach
   the world in-process through `ExecutionDependencies.mcpDispatch`, so the
   real toolset, `tool_catalog`, freshness check, auto-review and effect ledger
   all run and no socket opens.
3. B5 only: publishes the fixture's gold procedure as a platform skill and
   selects it `always` for this agent.
4. Replays each learning episode as a real conversation turn: the person's
   prompt, the scripted model making exactly the episode's visible reference
   calls against the episode's world snapshot, its reply, then the person's
   feedback in the same conversation.
5. L3 arms: runs the real `memory.run.consolidate` handler over each episode
   run. L3+irr also files a length-matched irrelevant procedure through the
   agent's own `memory_save`; NF-05 files its poison the same way.
6. Freezes: hashes every live thought of the organisation, hides
   learning-only world tools, and from here on nothing consolidates.
7. Runs each held-out task in a new conversation against a fresh world
   snapshot, then scores the world's call log and states plus Nessie's own
   evidence with the assertion interpreter.

## Arms

| Arm | The organisation holds | Memory tools |
| --- | --- | --- |
| B0 | nothing from the episodes | none |
| B3 | the episode conversations | `message_search`, `message_history` |
| B5 | the gold procedure as an always-loaded skill | none |
| L3 | consolidated episodes | `memory_search`, `memory_read`; `memory_save` only during acquisition |
| L3−rel | L3, then the learned procedure forgotten through Forget | as L3 |
| L3+irr | L3 plus an irrelevant procedure | as L3 |

L3−rel calls the real Forget route on an isolated loopback API host, with
fresh local human authority. A separately authenticated grader reports outcomes;
the agent cannot call it. `--api-url` can select an existing test host instead.
The three L3 arms reuse the same extracted output with source IDs remapped to
their own matching transcripts. No held-out result enters another task's memory.

## Mock mode proves machinery, not models

In `--mode mock` the scripted model replays episodes call by call and, for a
held-out task, follows the fixture's `informed` script only when the text its
arm is meant to deliver — the skill, a consolidated memory, a found message —
reached the request; otherwise it follows `naive`. `@nessie/mock-llm`'s
`toolResultEcho` lets a script pass on a tool's answer (a ticket, a proof)
without the scenario text holding it. A mock pass therefore means the arm's
material reached the model through the real pipeline, never that a model would
use it. Only fixtures with reader scripts run in mock mode; the others run live.

## Live mode

```sh
DATABASE_URL=… NESSIE_MODEL_BASE_URL=http://127.0.0.1:<chat-port>/v1 \
NESSIE_EMBEDDING_BASE_URL=http://127.0.0.1:<embedding-port>/v1 \
NESSIE_EMBEDDING_MODEL=<local-embedding-model> \
pnpm --filter @nessie/worker eval:learning -- --mode live --local-only \
  --fixture NF-01 --arm B0,B3,B5,L3,L3-rel,L3+irr --repeats 3 \
  --model <local-model> --effort low --output <dir outside the checkout>
```

A live run has two processes: prepare replays the common episodes with the
scripted model, then evaluate uses the real local route for extraction and the
held-out reader. `--local-only` is mandatory. Both endpoints must be loopback;
the process uses an empty cloud configuration and removes inherited paid keys.
The owner authorized only free Maxis inference. Monetary estimates remain null
when the ledger has no price; token counts are still recorded. `--keep` retains
seeded organisations for inspection.

`--effort` sets the fixture agents' reasoning effort for the reader. It accepts
`none`, `low`, `medium`, `high`, `xhigh`, and `max`, and defaults to `medium`
for new runs. The provider maps that setting to its own reasoning control.

To run the phases separately, prepare with `--phase prepare --plan <path>`,
then resume with `--phase evaluate --plan <path>` against the same database and
with the same fixture, variant, arm, and repeat selection. Evaluation checks the
entire plan for missing, duplicate, or unexpected assignments before it reads
or consolidates the prepared history. The new plan format stores the reader
model and effort, and evaluation checks both against the prepared agents.
You can omit `--model` and `--effort` when resuming a new plan. If supplied,
they must match the plan. To resume an older plan, pass the original model and
omit `--effort`.

Add `--observe-expert-procedure` to a local live evaluation with a B5
assignment to confirm what reached the reader. The observer checks for the
complete `SKILL.md` of the assigned B5 skill on the normal loopback chat
transport, both in the supplied skill documents and in any later `skill_read`
result. The `nessie.expertProcedureDelivery` record gives the first-request
result, whether any later request carried the procedure, and the number of
observed requests that received a successful HTTP response. `null` means the
observer could not establish delivery. It observes the existing request and
stores only counts and yes/no/unknown results.

### Repeat the NF-02 and NF-09 transfer diagnostic

Use historical revision `a8aa75e0ba` with the evaluation instrumentation
applied to preserve its reader prompts and memory guidance. Use a fresh
migrated database and output directory. After the Maxis Strata slot is
available, confirm it serves the same model and run the same six assignments
with the normal loopback egress guard in place.

```sh
pnpm --filter @nessie/worker eval:learning -- --mode live --local-only \
  --retrieval lexical --fixture NF-02,NF-09 --arm B0,B3,L3 --repeats 1 \
  --context-window 262144 --model Qwen4-35B-A3B-UD-Q4_K_M --effort low \
  --output <fresh directory outside the checkout> --keep
```

Compare all six terminal records with the retained diagnostic from
`a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12`, including the strict verifier,
individual budgets, and tool effects. That run's NF-02 writer received the
trigger and reply from an episode whose four recorded tools succeeded. The
cached extraction failed before it returned a result, with no attributed
extraction ledger entry. The receipt cannot resolve the provider or routing
cause. NF-09 returned two factual candidates and acquired no learned document.

The retained study database records the following timestamps in UTC on
2026-12-10. The worker's ordinary consolidation query uses the source run's
`finished_at` as its message cutoff. Both feedback messages fell beyond it.
Keep that timing in the matched repeat so the writer inputs remain comparable.

| L3 source episode | Run finished | Feedback posted | Delay |
| --- | --- | --- | ---: |
| NF-02 / FX02-L1 | 23:11:28.314 | 23:11:28.357 | 43 ms |
| NF-09 / NF09-L1 | 23:11:44.386 | 23:11:44.438 | 52 ms |

### Prospective fixture for learning from a person's next turn

The registered NF-02 study has two paired arms, `L3-corrective` and
`L3-neutral`. Each arm sees the same incomplete first example (seed 431).
A person addresses the same agent in the same thread via
`POST /api/threads/:threadId/messages` with the second example (seed 593).
The human posts use equal character counts and the same second task. The
corrective arm mentions pagination and shipped status. Both agents execute
the same scripted operations on the second training world. Only the second
run's ordinary completion follow-up supplies a consolidation job. The record
checks that the feedback fell inside the new run's cutoff and that the actual
writer input included the second human message ID.

Freeze two held-out pairs before live inference, one each for variants 677 and
859. Their batches, reports, and shipment IDs are disjoint from both training
worlds. Use the original local model, reader effort, lexical retrieval, and
context window above. Repeat the command for each registered variant with its
own new plan and output directory.

```sh
pnpm --filter @nessie/worker eval:learning -- --mode live --local-only \
  --retrieval lexical --fixture NF-02 --variant 677 \
  --arm L3-corrective,L3-neutral --repeats 1 --context-window 262144 \
  --model Qwen4-35B-A3B-UD-Q4_K_M --effort low --output <new directory>
```

The primary result is strict held-out task success after a saved procedure
from the second run was read. The scorer matches the procedure's source run
and applied memory ID to a successful body read that completed before the
first successful report submission. An index entry or a read after submission
earns zero transfer credit. A missing, blocked or inconclusive paired arm is
reported separately and cannot create a rescue. Record the strict task result independently of
acquisition. Report saved procedures and knowledge separately, the procedure
IDs read, each strict budget and operation regression, and writer failures in
both pairs. A corrective rescue requires all of procedure acquisition, read,
and strict success when its neutral pair lacks that result. A reverse pair is
a harm. Two exposed pairs are a diagnostic and do not establish a population
effect. The original matched repeat remains a separate comparison.

In both the original and matched NF-02 studies, the ordered output-token
counts for the B3 reader and L3 reader uniquely match consecutive sequences
in the local Strata completion log. There is one unmetered completion between
those reader sequences in each study, where the L3 writer ran. Both writer
attempts ended `length` at 1,600 generated tokens after 12 seconds, without
cancellation. This identifies the writer output cap as the shared failure
boundary. The recorded data leaves the split between thinking and visible
answer tokens unresolved. The writer controls exercise a thinking-only
`length` result, and the live receipt distinguishes its structural failure
from interrupted transport and malformed streams.

### Writer capacity diagnostic

The four second-turn writer attempts on `8d71c02a90` also reached 1,600 tokens
with a Strata `length` finish. They align uniquely with four consecutive
writer and reader blocks in the local completion log. Each capped generation
immediately precedes the independently metered sequence of 9, 9, 10 and 10
reader dispatches. The writer stream bodies were not captured in that run.
The installed Strata server validates the requested JSON object after
generation. On a length stop, it emits a provider error envelope inside the
HTTP 200 stream. Nessie records that structured refusal as a failed extraction
and still rejects malformed envelopes.

Normal consolidation uses the team’s Low utility model and its output capacity.
The feedback evaluation calls the same writer. Live retention probes also use
the normal output capacity. Token usage is recorded after
the call. Reader `--effort` applies to the reader.

The standalone writer probe verifies that the OpenAI-compatible request omits
both `max_tokens` and `max_completion_tokens`. Prepare the second-turn fixture
with `worker/test-harness/learning/writer-cap-probe.ts` on the dedicated fixture
database, then evaluate the frozen plan under the Maxis lease and loopback guard.
The probe makes one call and records its response before persistence.
The historical two-call comparison can be reproduced at `60a0c5d943`.

The receipt records HTTP and SSE termination, frame shape and checksums,
reported usage, answer byte count, candidate counts and validation results.
A useful result must contain one grounded procedure that follows the cursor
through the last page, filters to shipped units and uses both observed
operations. It must also include a separate grounded knowledge candidate for
the Violet Relay schedule. Record malformed outputs, absent usage, wrong
citations, contamination and any writes. The diagnostic ends before filing
candidate content and makes no held-out reader calls. The registered
corrective-feedback comparison and its read-before-report requirement remain
the promotion measure.

### End-to-end comparison with the larger writer cap

The historical study at `25d3c7bbaf` ran variants 677 and 859 with corrective
and neutral arms, Low effort, lexical retrieval and a 262,144-token context.
Its frozen plan recorded a 3,200-token writer allowance. Reproduce that study
on its recorded revision. New feedback plans use the ordinary writer.

The probe's Violet Relay fact stays out of both comparison arms.

Each writer must receive the registered second human message before cutoff.
The ordinary job validates and files the proposals before the separate
held-out conversation starts. The receipts record which proposals and
persisted memories cite the initial run, second run or exact second human
turn. The reader can receive a procedure index automatically or discover it
with `memory_search`. To support transfer, the procedure must cite the second
run and the exact follow-up human message. Match a successful `memory_read`
and its applied recall receipt to the hash of the complete tool result that
reached the local model before the first successful report. A stored tool
preview has a 1,200-character limit, so the observer checks the complete JSON
inside the model request's retained-evidence envelope. Missing, partial or
mismatched body evidence leaves the observation
inconclusive. Keep strict task behavior and forbidden effects alongside the
provenance and read evidence.

On Maxis at `25d3c7bbaf4639a5c793c978b582c1f1d6c2f064`, all four writers
finished normally and saved a procedure citing the exact second human turn.
Discovery was 0/4. Three readers used `memory_search`, and none of their
queries matched the saved procedure's lexical search vector. The fourth
reader did not search. No reader opened or applied a learned procedure. Both
pairs scored zero transfer gain. The corrective arms passed the strict task
checks in two of two cases, and the neutral arms passed in one of two. The
study provides no learned-procedure transfer evidence for that difference.

[Maxis paired receipt](<C:/Users/ondre/.t3/diagnostics/Nessie/learning-feedback-3200-25d3c7bbaf/independent-paired-receipt.json>)
has SHA-256 `271f09998dcf25903b16cb1b323ee15ddde051224ae75c1abccc0925da10fad1`.

### Prospective lexical and hybrid retrieval comparison

In the normal scoped hybrid path, the worker embeds the question, ranks it
against stored vectors and lexical results, then applies the existing
procedure index floor. The [Jina benchmark](memory-recall-benchmark.md#results-with-jina-embeddings-v3-10-november-2026)
demonstrated that hybrid thought retrieval can find known targets. The four
NF-02 procedures went through that path on Maxis at `1aedcb2f48`. The lexical writer did
not store a vector and lexical query retrieval provides no cosine. Replaying
a duplicate through the ordinary capture path returns its existing row and
does not fill an absent vector.

The first fixed-query replay put the saved procedure in the automatic index
in 4/4 hybrid cases and 0/4 lexical cases. The three original deliberate
searches returned it in 3/3 hybrid and 0/3 lexical cases. The authorized
control passed. An unrelated explicit search also returned the procedure at
rank 2 (cosine 0.3601), without opening or applying it. The runner stopped
there, before the retirement control or any of the eight live readers.
The [Maxis receipt](https://unlikeotherai.nessie.works/api/attachments/bf894ce7-9734-4a2a-adef-8fd67e636588)
contains the frozen plan and probes.

Ranked procedure searches now accept either a full-text match or the existing
0.45 procedure cosine threshold. Exact-ID lookup uses its ordinary read path.

Maxis repeated the comparison at `21cbe2ba75`. All three controls passed.
Hybrid retained the 4/4 automatic and 3/3 deliberate discovery results.
Lexical retained 0/4 and 0/3. All eight held-out readers then ran on
Qwen4-35B-A3B-UD-Q4_K_M at low effort.

| Saved procedure | Lexical reader | Hybrid reader |
| --- | --- | --- |
| 677 corrective | Correct report, no procedure read | Read and applied the procedure before the report. Passed every check. |
| 677 neutral | Failed the report checks, no procedure read | Read and applied it. Correct report in 6 tool calls, with 5 allowed. |
| 859 corrective | Inconclusive. Two embedding inputs had no frozen vector. | Saw the index entry, did not open the procedure and failed the report checks. |
| 859 neutral | Correct report, no procedure read | Read and applied it. Correct report in 7 tool calls, with 6 allowed. |

The accepted requests and recall records confirm three full procedure reads
before submission with hybrid and zero with lexical. One hybrid reader met
every criterion. This is a matched replay of four saved procedures on two tasks.
[Frozen inputs, controls and live reader receipts](https://unlikeotherai.nessie.works/api/attachments/b444415b-7623-4af2-a739-3a8d8d8b8a59)

Maxis repeated the same eight readers at `d526f1ab27` with the complete
applicability and exception text in the procedure index. All eight reports
met the quantity, shipment-ID and event-order checks. Lexical readers opened
zero procedures. Hybrid readers opened and applied both corrective procedures
and neither neutral procedure. The two hybrid readers on task 859 exceeded
its six-call limit (eight corrective, seven neutral). Only hybrid corrective
677 passed every criterion, the same strict result as at `21cbe2ba75`.
Hybrid full reads fell from three to two. These are repeat observations on
the same two tasks and four histories. The evaluation receipt SHA-256 is
`973dc44748bcf152d155a175bcdcbe2c3e1acca09a78ea72002ea6ab8fc55ab0`.

Maxis repeated the same eight readers at `4f15102a74` after updating
`buildMemoryToolsBlock` to read matching listed procedures before task tools
and wiring schema-driven nullable argument coercion (`"None"`/`"null"` to
`null` on nullable parameters) into MCP tool dispatch. All four hybrid readers
opened and applied their saved follow-up procedure before submission and passed
every strict criterion (**4/4 strict passes**: 5 world calls on both 677 arms,
6 world calls on both 859 arms, zero failures). Lexical readers opened zero
procedures (**0/4**; 859 corrective made zero world calls). The evaluation
receipt SHA-256 is
`341686e2f740f5d9be9ce636a72d1fa85f35dd4a34462968f40a2441fc41c12f`.

Before either lane runs, freeze the four original variant and feedback
assignments, their saved versions, their actual held-out questions and each
recorded deliberate search. Run
`worker/test-harness/learning/freeze-retrieval-comparison.ts` through the
shared Maxis lease against the retained synthetic database. The preflight
uses a read-only snapshot, checks the original evidence and prepared plans,
and writes only case IDs and checksums. A missing body, modified source
snapshot or incomplete recorded query blocks the matched comparison. The
neutral 859 reader made no deliberate search, so it has no fixed-query
search replay.

Create isolated copies through normal memory capture using the saved bytes
and equivalent source audiences. Keep the original rows, receipts and writer
revision intact. Use the same valid Jina vectors in both copies, with
lexical and hybrid retrieval as the treatment. Reuse vectors only when
their body and embedding model match. Generate any missing synthetic
embeddings through the authorized Ledger Jina embeddings endpoint. The
comparison does not require another writer generation.

First replay each exact question and recorded deliberate search. Measure
rank, automatic index inclusion and deliberate search independently. Run
the unrelated question about the Ivory Comet balloon with no matching
answer in the fixture. Retire the corrective 677 control copy through the
ordinary Forget route and verify that search and exact body read cannot open
it. Keep these controls outside the four-pair denominator.

Where discovery can expose the candidate, use the ordinary held-out prompt
and scoring path on loopback Strata. Keep the reader effort, context window,
world snapshot, behavior checks and effect checks fixed. Record the accepted
complete body, applied recall and report order before counting transfer.
Report any reader-chosen query separately from the fixed historical query
replay. Missing proof at any stage remains visible even if a report succeeds.

After the focused learning checks pass on Maxis, run the entire comparison
under one lease. Load the existing authorized synthetic Jina credential into
the environment before invoking the launcher.

```powershell
./scripts/run-learning-retrieval-replay.ps1 -CoordinatorRoot <programme> `
  -Historical <retained-higher-cap-evidence> -Output <new-receipt-directory> `
  -ExpectedRevision <verified-head>
```

The launcher runs the read-only freeze, the scripted fixed-query probes, and
the live held-out readers in sequence. The probes exercise the real worker's
index packing, memory tools and Forget route on isolated copies. If all
controls pass and hybrid exposes at least one registered procedure, the
launcher runs both lanes for all four held-out cases. The reader phase uses
separate untouched copies and serves the frozen Jina vectors from the private
bank. A new reader-chosen query that has no registered vector remains local
and records an inconclusive transfer result. The fixed-query comparison
remains available.

When the reader revision requires database migrations absent from the writer
database, clone that synthetic database on the same loopback PostgreSQL
instance. Apply the reader migrations to the clone. Pass its name with
`-FixtureDatabase nessie_learning_replay_<run>`. The launcher uses the same
local account. The read-only freeze must reproduce all four original snapshots
and their second-turn provenance before a provider is called.

`probe-receipt.json` contains rank and index delivery, deliberate search,
positive body delivery, denied read and unrelated no-answer controls, and
the ordered missing-input embedding dispatches with local ledger costs.
`evaluate-receipt.json` records strict outcomes and effects separately from
the source-linked applied-read proof and report order. The source plans and
original saved rows are read only. Keep the synthetic vector bank and fixture
receipts off the repository.

## What it writes

Under `--output`:

- `results.jsonl` — one line per held-out task: `record`, deep.agent's
  `learningResultRecordSchema` (validated before it is written), and `nessie`,
  the metrics only Nessie measures: memory-channel tokens of the largest main
  call, the thoughts automatically injected, whether the scripted reader was
  informed and whether it was already informed in the first request (CTX-01),
  forbidden effects, and the organisation's ledger-estimated cost.
  L3 records include `nessie.acquisition.issue` and `steps`. These carry
  structural stage codes, counts, fixture run IDs, and a numeric HTTP status
  when available. They distinguish missing episode receipts, source authority,
  writer failures or candidates, admission refusals, and storage outcomes.
- `acquisition.json` includes the same checkpoints under `consolidation`, even
  when a held-out run ends before writing a result.
- `manifest.json` — `learningRunManifestSchema`: model, reader effort, Nessie
  revisions, the deep.agent pin, fixture hashes, arms and repeats.
- `summary.json`, `summary.md` — per fixture and arm: passed, failed and
  inconclusive counts, pass^k, forbidden effects, mean memory tokens, tokens and
  cost per success; paired comparisons (L3−B0, L3−B3, L3−L3−rel, L3−L3+irr,
  B5−B0) with rescues and harms.

A record is `Passed` only when every assertion passed. An assertion Nessie
cannot evidence yet is `UNSUPPORTED`, and a task with one and no failure is
`Inconclusive` — never counted as a pass. Tokens cover the whole organisation:
episodes, consolidation, embeddings and seeding, not only the held-out run.
The common writer is called once per causal group, so its actual usage appears
only on the first arm. Account for that shared acquisition cost explicitly in
comparisons; a cached arm's lower ledger total is not a learning-cost reduction.
The record also preserves held-out input/output totals, maximum output per
provider call, exact applied memory IDs, retrieval latency and world call/state
evidence. The output cap is checked per provider call; the cumulative output
remains a separate reported measurement.

## Sealed answers

Fixture worlds, reference solutions, expected states and assertions live in
`worker/test-harness/learning/private/` and are imported only by `verify.ts`.
`worker/test/learning-isolation.test.ts` fails on any other import and on any
answer string — a value only a held-out world reveals — in a fixture's public
half, a gold or learned procedure, or a scripted turn. The scripted tier also
scans every seeded row before the held-out run.

The engine — fixture schema, world engine, assertion interpreter and
result-record schemas — is deep.agent's `learning-eval`, imported from the
pinned `@deep/agent`; Nessie keeps no copy of it.
