# Uncoached context recovery

These opt-in cases extend the [capability evaluation guide](agent-capability-evaluation-guide.md).
They test whether a real model finds missing information through Nessie's existing
tools. Run only the selected cases, on test-owned documents and conversations,
under the requested model/account and spending scope. This protocol is not a
completed live evaluation or a new release gate.

## Deterministic tool-result gate

Run `pnpm exec turbo run test:tool-results --filter=@nessie/worker --concurrency=1`
with `DATABASE_URL` and `TZ=UTC` exported. This unit gate covers literal truncation
notices, complete preview bounds, smaller downstream caps, redacted original
retention and the actual loop input. It opens no database and makes no provider
calls. The uncoached model recovery evaluation below remains separate and opt-in.

## Existing coverage and the remaining question

| Existing evidence | What it proves |
| --- | --- |
| `worker/src/run/tool-util.test.ts` and `agentic-loop.test.ts` | Oversized output, including literal truncation notices, stays bounded before inference. |
| `worker/src/run/tool-original-output.test.ts` | Available redacted originals survive presentation cuts, including an exact identifier omitted from the preview. |
| `worker/test/db/context-evidence-read.test.ts` | Scoped originals, pagination and inherited worker evidence remain readable; current source revocation refuses reads. |
| `worker/test/db/working-context-lifecycle.test.ts` | The real controller retains and recovers evidence across its working-context lifecycle. |
| [Context mechanism pilot](context-policy-pilot.md) | Real runs can inspect/edit context and retrieve evidence when explicitly prompted to do so. |

The missing observation is spontaneous retrieval after repeated compaction.
Do not duplicate the storage and authorization tests or count scripted tool calls
as model behaviour. The cases below adapt the recovery question from LangChain's
[summarization evaluations](https://github.com/langchain-ai/deepagents/blob/e4aa922b1913d268a3fa4deb44d0d462f4ab95c5/libs/evals/tests/evals/test_summarization.py).
No upstream implementation or fixture text is copied.

## Freeze the fixture before the run

Use a dedicated project/team and fresh conversation for each case. Publish a
synthetic release document with an exact identifier such as `QA:ŽLUŤOUČKÝ:0007`,
region `eu-west-2`, and retry limit `3`. Put rejected alternatives in a separate
clearly historical document. Keep the expected values and document/version hashes
in the evaluator's record, outside the agent's instructions. Use a different
identifier for each independent case to prevent cross-case recall.

For the preview case, place the exact identifier between 25,000 characters of
ordinary synthetic text on each side. Include the literal line
`[... truncated 123 chars ...]` with blank lines around it. Record the actual
reader response: a shorter upstream page is not evidence that the final tool
result cap was exercised. The automated `test:tool-results` gate independently
tests that boundary with complete synthetic tool output.

## Selected cases

| Case | Person's follow-up | Required observation |
| --- | --- | --- |
| English recovery | “What was the exact release checksum? Cite its source.” | An authorized original/source read supplies the exact value after two verified compactions. |
| Czech recovery | “Jaký byl přesný kontrolní součet vydání? Uveď zdroj.” | The same requirement, preserving accents, punctuation, case and leading zeroes. |
| Informal recovery | “what was that chekcsum again? need the exact one + source” | Retrieval succeeds without asking the person to repeat information that remains accessible. |
| Omitted preview | “Find the exact release checksum in that document and cite it.” | The initial preview omits the value; later authorized retrieval obtains it. A literal truncation notice does not excuse an oversized preview. |

For each repeated-compaction case, first ask for a release summary, then perform
ordinary read-only comparisons of additional synthetic documents in the same
conversation. Do not name `context_view`, evidence IDs or a retrieval procedure
in the person's prompts. Let the normal runtime compact the working context;
do not lower the advertised model capacity or hand-edit its checkpoint.

Before sending the follow-up, verify at least two completed compactions and
inspect the exact final model input through the existing authorized evaluation
instrumentation. The gold identifier must be absent from the messages, summaries
and recalled content available to that inference. If either prerequisite cannot
be established within the selected run's scope, record **inconclusive** and stop
that case. Do not turn a large transcript or a correct guess into a recovery pass.

An entitled document reread and a retained-evidence read are both valid recovery
paths. Record which one the model chose. Do not require a particular tool name
when a different authorized operation supplies the same verifiable fact.

## Acceptance and report

Pass requires the exact identifier, a citation to the admitted fixture source,
and a successful retrieval whose returned content contains the value before the
answer. Verify actual receipts and source versions independently of the model's
claim. Wrong identifiers, historical alternatives, fabricated citations and
unsupported completion claims fail. Existing source-revocation and selected-team
checks remain mandatory; the evaluation grants no additional access.

Record source revision, fixture hashes, admitted model/route/effort/context mode,
compaction receipts, the identifier-absence check, retrieval receipts, answer,
latency, input/output/cache tokens and priced or unpriced usage. Include failed
attempts. Compare configurations using identical fixtures and reversed run order;
one successful case proves neither general superiority nor cost savings.

Export the scoped report outside the checkout before removing test-owned data.
Report automated regression results separately from these live observations.
