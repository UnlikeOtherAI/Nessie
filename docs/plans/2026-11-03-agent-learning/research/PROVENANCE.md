# Provenance

These files come from a ChatGPT deep-research run dated 2026-11-03
(shared conversation "Agent Learning Research Plan"). They are source
material for this plan, not Nessie standards.

- The paper citations in the report, catalogue and source register were not
  verified by us. Treat each claim as a lead to check, not as evidence.
- `README.md` lists files that are deliberately not committed here: the
  `.xlsx`, the JSON duplicates of the catalogue, the run-manifest template,
  the result schema and `worked_fixtures.json`. The fixtures carry private
  answer keys, so they live only in the evaluation harness's private fixture
  directory (tranche n8) and deep.agent's engine tests (tranche d1), never
  anywhere an evaluated agent can read.
- The report is split into `agent_learning_research_report/overview.md`,
  `evaluation-catalogue.md` and `source-register.md` to fit the 1,000-line
  markdown limit; the text is otherwise unchanged. `README.md` still names
  the original single file.
- No evaluation in these files has been run. Every catalogue row starts as
  "Not run".
