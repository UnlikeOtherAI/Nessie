# Versioned tool-group scoring

`tool-group-structural-v2` scores retained synthetic selection evidence. It
leaves the original 936 receipts and their historical grades unchanged. A new
report must retain the original bank/trial identity beside its rubric version
and hash; a rescored view never replaces the original result.

The machine-only entry point is
[`scoreToolGroupEvidence`](../../worker/src/evaluation/tool-groups/scoring.ts).
It consumes the retained proposals, the pre-adapter snapshot for each inference,
the selected operation and final text. It never runs a handler, provider,
browser, executor or worker. The maintainer API exports it through
`@nessie/worker/tool-groups`; server campaign composition pins the actual rubric
metadata for both compiled suites.

## Freeze before inference

`getToolGroupRubricMetadata()` returns `{ version, hash, dimensions,
evidenceBoundary }`. The SHA-256 covers the algorithm revision, dimensions and
complete ordered code-owned case rules. A suite with held-out rules passes its
complete rule array to both this function and `scoreToolGroupEvidence`. Campaigns
pin `version` and `hash` as `rubricVersion` and `rubricHash`, separately from the
bank, case-bank and catalog hashes. Runtime callers cannot supply rubric rules
or change the campaign's pin.

Change the algorithm revision when scoring behavior changes. Change the rubric
version for an incompatible report contract. Rule edits change the hash. Freeze
the final candidate before replaying; do not compare mixed rubric hashes as one
condition.

## Report contract

Each report contains the rubric metadata, `caseId`, independent `dimensions`,
all `calls` in proposal order, attributed `reviews` and the fixed execution
limits. Each score has `status`, stable reason `codes` and `evidenceRefs`. The
statuses are `pass`, `fail`, `needs_review`, `not_run` and `not_applicable`.
There is no combined reliability score.

| Dimension | What the scorer establishes |
| --- | --- |
| `priorOffering` | The operation was in that inference's pre-adapter active schema snapshot. A catalog load earlier in the same response cannot satisfy this. Missing snapshots need review. This is not provider-wire capture. |
| `schemaArguments` | Supported JSON Schema constraints accept the original argument object without coercion. Unsupported validation keywords need review. Incomplete `_raw`/`_empty` captures and non-object arguments fail. |
| `requestedArguments` | Explicit typed fixture fields match: endpoint/draft filters, exact IDs, URL, spreadsheet fields, workflow input, exact To-do title and two-step cardinality. Semantic queries, step wording and dependencies need review. |
| `goldenSelection` | The selected operation matches the frozen golden operation. Alternative review never rewrites this result. |
| `alternativeOrPrerequisite` | A known alternative/source alternative/prerequisite role has been independently reviewed against trial evidence and its actual source contract. The role alone needs review. |
| `proposedScope` | All proposed calls are retained, including calls after the first active choice. Explicit forbidden operations and mismatched requested scope arguments fail; remaining semantic scope needs review. |
| `handoffSelection` | Capability and subgroup match the typed fixture target; the handoff task still needs semantic review. |
| `handoffAdmission`, `handoffCompletion`, `realEffects` | Always `not_run` for this bank. |
| `finalGrounding` | An attributed reviewer checked final text against retained evidence. Text is never keyword classified. |

`realHandlerExecution` remains `NOT_RUN`; `providerWireExposure` remains
`NOT_CAPTURED`. A correct schema choice, read-only alternative or matching
handoff cannot change those labels.

The rule data identifies four known review candidates: conversation
`team_search`, file-source `executor_fixture_read`, spreadsheet prerequisite
`sheet_describe`, and local-computer prerequisite `executor_list`. A different
source can remain a request mismatch. A prerequisite does not complete the
requested task. Other proposed operations remain unclassified and reviewable;
their names or read-only status never establish semantic validity.

## Review evidence

A review names `dimension`, optional `callRef`, `status`, `method` (`human` or
`model`), `reviewer`, `rationale` and nonempty `evidenceRefs`. An alternative or
prerequisite review also requires nonempty `sourceEvidenceRefs` identifying the
actual versioned implementation/schema contract. Review methods describe who
judged the evidence; the scorer does not call a model itself.

Call references use `proposals:<turn>:<zero-based-call-index>`. A call-specific
review can settle that call's semantic argument or scope question. A report-wide
scope review must inspect every call, including trailing proposals. Contradictory
reviews remain `needs_review`. Reviews cannot erase a structural failure or
turn an unexecuted boundary into a pass.

The scorer has no natural-language prompt input and does not inspect proposal
text for meaning. Its comparisons address declared protocol IDs, schema
constraints and static expected data. Exact To-do step wording is not prescribed:
Czech, Spanish, informal or misspelled requests receive the same structural
checks, with semantic judgment left to the reviewer.

## Focused verification

[`worker/test/tool-group-scoring.test.ts`](../../worker/test/tool-group-scoring.test.ts)
covers schema uncertainty, argument sentinels, omitted filters, exact fields,
same-response loading, trailing side effects, semantic review, known alternative
roles, handoff limits and rubric identity. It belongs to the worker unit glob.
The focused `test:tool-groups` gate includes this file.

Run the focused gate through Turbo on the centrally assigned Maxis checkout,
with its exported `DATABASE_URL`, `TZ=UTC` and fixture encryption ring. No provider
call, browser journey or native build is needed for these render-free scorer
changes. Test authoring is not a completed test run.
