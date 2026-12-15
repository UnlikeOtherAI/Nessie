# HubSpot identifier query repair

The live KiloMayo company preview paused with `DEEPCRM_VALIDATION_FAILED`
after HubSpot returned 25 company IDs, before the first customer write.
DeepCRM company domains and person emails are multi attributes. Nessie's
sync provider sent a scalar operand with `eq`, which requires the complete
array for a multi attribute.

The official DeepCRM query compiler reproduces `VALIDATION_FAILED` with
`detail: invalid_value` for both multi domain and multi email scalar equality.
Its documented `contains` operator performs exact canonical element
membership for these multi attributes. Scalar equality remains valid. Sources:
`deepcrm.live/packages/schema-engine/src/query/compile.ts`,
`deepcrm.live/docs/schema-engine.md` section 5.2, and its MCP records test.

Repair the DeepCRM sync provider's identifier lookup using the live attribute
metadata: multi email/domain lookups use exact element membership; scalar
lookups retain equality. Do not use scalar `contains`, which matches text
substrings. Keep candidates as human-review nominations; a shared domain
never automatically links, merges or overwrites customer records.

Kimix confirmed the diagnosis and operator choice, and requested that dirty
identifiers must not pause the entire preview. Use DeepCRM's own typed operand
validation rather than duplicating its email/domain parsers. Only an identifier
query rejected with `VALIDATION_FAILED` and the structural `invalid_value`
detail becomes an identifier-specific refusal. Matching keeps that source row
in review as `candidate_search_incomplete` and advances the scan, without
claiming the identifier is absent or authorising creation. Other validation,
schema, policy, authentication and provider errors still propagate. Missing
or archived destination attributes remain errors. No raw rejected value or
provider payload is retained.

Verify multi emails, multi domains, scalar identifiers, canonical case,
multiple candidates and provider refusals in the sync tests. Run the focused
Turbo suite with its dedicated database, lint and typecheck. After green CI
and production promotion, resume the existing company preview through the
current person's authenticated settings page and verify the first scan step.

This repair changes no credentials, identity, customer data storage, sync
direction, activity delivery or approval rules. The personal key's HubSpot
pipeline restrictions and missing ticket/email read access remain separate
unfinished coverage. No real customers have yet been imported.

## Review

Kimix confirmed the diagnosis and approved the amended plan on 2026-09-30.
The review verified the official error payload and serialization, exact multi
membership, scalar equality and the fail-closed per-record review path.

## Local verification

The focused Turbo provider/Postgres suite passed 83 tests without skips.
Root lint passed all 44 package tasks and repository guards; the API and its
dependency type checks passed all 35 tasks. The actual repaired Nessie provider
was also exercised against the official DeepCRM query compiler: multi/scalar
email and domain queries and scalar reference equality were accepted, and
malformed identifiers produced the bounded identifier refusal. No customer
records were written by these checks. Live resumption awaits production
promotion of this repair.
