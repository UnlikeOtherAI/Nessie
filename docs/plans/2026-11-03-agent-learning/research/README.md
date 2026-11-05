# Agent learning research and evaluation pack

Research date: 3 November 2026. Newest primary source: 2 November 2026.

## Status

This pack contains research, an implementation plan and test specifications. **No agent evaluation or model training has been run.** The 192 tests are definitions, not 192 independent experimental observations. The 12 synthetic fixtures require adapters and contain private answer keys. Schema and arithmetic checks are deliverable validation, not learning results.

## Contents

- `agent_learning_research_report.md`: full research, architecture, implementation and evaluation plan; compact 192-test appendix; 58-source bibliography.
- `evaluation_catalogue.xlsx`: filterable catalogue, run plan and evidence sheets. All test statuses begin at Not run.
- `evaluation_catalogue.json` and `evaluation_catalogue.csv`: all 19 fields for every test.
- `evaluation_catalogue_full.md`: full text specifications, including controls and proposed gates.
- `worked_fixtures.json`: 12 private evaluator fixtures, with worlds, tool contracts and exact outcomes.
- `worked_fixtures_README.md`: adapter, exposure and validity guidance.
- `evaluation_protocol.json`: comparison arms, causal interventions, study types, accounting and promotion gates.
- `evaluation_run_manifest.template.json`: fill in models, versions, budgets, splits and statistical decisions before running.
- `result_record.schema.json`: suggested result interchange format; no fabricated results are included.
- `source_register.json`: 58 distinct primary sources and aliases, with dates, evidence status and short caveats.
- `checksums.sha256`: integrity hashes of the pack's files.

## Start here

1. Choose a concrete workload, outcome definition and claim about learning.
2. Implement the sandbox adapters and verify graders with known-correct and deliberately faulty traces.
3. Populate the run manifest, including a primary resource cap and workload-specific gain/regression margins.
4. Establish stateless, recency and strong raw-history retrieval baselines.
5. Run relevant P0 mechanism tests; use a pilot to estimate variance and required independent histories.
6. Compare frozen checkpoints on sealed fresh tasks, then evaluate adaptation through prequential streams.
7. Add broader P1/P2 tests as the candidate's mechanisms and deployment risks warrant.
8. Promote only measured improvements that meet retention, integrity, cost and recovery gates.

## Protect evaluation validity

Never pass the full fixture bundle or reference solutions to the evaluated agent. Expose only allowed prompts, public interfaces, actual observations and permitted feedback. Keep sealed audit outcomes inaccessible to memory writers, curators and trainers. Repeatedly optimized validation cases are not an untouched test set.

Use common fixed histories to isolate memory transformations. Use independently evolving histories to compare complete online agents. Report these designs separately. Current deletion requests and permission revocations must remain effective after any rollback.

## Interpretation

Published results are author-reported unless the report explicitly describes an independent comparison. A recent preprint, an accepted paper and an official engineering article have different evidential roles. Recommendations and test designs are proposed synthesis, not universally validated product requirements.
