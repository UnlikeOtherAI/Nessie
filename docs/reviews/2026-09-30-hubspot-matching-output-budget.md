# HubSpot matching output allowance

## Diagnosis

After the identifier query repair reached production, the live KiloMayo
company preview advanced without writing customers. Every scanned row still
reported `matching_model_unavailable`. The team-scoped usage ledger records
successful matching invocations of `meta/muse-spark-1.3-contributor`; the
recent calls each consumed exactly 250 output tokens. The settings model test
of that same provider/model answered successfully with its 1,024-token
allowance. No raw customer values, prompts or credentials were retained.

The matcher limits query suggestions to 250 tokens and candidate ranking to
400 tokens. Completion allowances include reasoning before the JSON answer.
The shared model client's JSON parser then treats an empty or unfinished
answer as a refusal. Exhaustion is the leading diagnosis from these bounded
observations; the ledger does not retain the upstream finish reason, so live
success after repair remains necessary to confirm it.

## Proposed repair

Give both bounded matching extractions a purpose-specific 4,096-token
allowance through the existing model client. Retain the configured provider,
model, reasoning policy, attribution, JSON schemas and human-review rules.
Do not add a global cap, retries, another model or automatic customer writes.
The response schemas still limit queries to three strings of 200 characters
and candidate IDs to ten strings of 200 characters. A provider refusal or
invalid JSON still leaves the row in review.

Exercise the real shared model client against an OpenAI-compatible fixture
that spends completion tokens reasoning before it can emit valid query and
ranking JSON. Demonstrate that the former small allowances produce no JSON,
then verify the repaired matcher recovers alias suggestions and ranking,
rejects foreign IDs, and writes nothing. Cover a still-truncated response to
preserve the unavailable-model review path.

Run the focused HubSpot suite through Turbo with a dedicated migrated
database, lint and API type checks. Deliver through a green PR. After exact-SHA
production promotion, continue the existing live preview and verify that new
rows receive ordinary name/company review rather than the model-refusal
reason. Earlier preview rows remain pending human review; no approval is
inferred from a successful suggestion.

Kimix approved the diagnosis and bounded repair on 2026-09-30. The public
[OpenRouter model catalogue](https://openrouter.ai/api/v1/models) advertises
943,718 maximum completion tokens for the deployed model; 4,096 is within
that limit. Review completed successfully before implementation.

The implementation passes all 85 focused provider/Postgres tests without
skips, root lint (44 package tasks plus repository guards), and API/dependency
type checks (35 tasks). The real-client regressions cover both recovered
suggestions/ranking and a response that still exhausts its allowance. No UI
files changed. Production confirmation of the updated allowance remains
pending promotion; the existing live preview has 225 rows in review and zero
handled records at the latest read-only checkpoint.

The full import still needs a service/private-app connection for pipelines,
tickets and historical emails. Missing contact names and shared canonical
company domains are separate data-quality decisions. This repair does not
claim those gaps are resolved or that customers have been imported.
