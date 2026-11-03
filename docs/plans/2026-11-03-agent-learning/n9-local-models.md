# n9 — Small models: format checks, Ollama arms, writer→reader matrix

Repo: Nessie. Wave 2. Depends on n4 and n8. Branch `claude/learning-n9-local-models`.

## Outcome

Evidence, not assumption, that the one procedure format and the 240-token
tier work for a 4–8B model, and that a frontier-written procedure helps a
small reader (catalogue SML-01, SML-02, XMD-01, XMD-02; pack FX09).

## Work

- **Ollama lane for the harness.** `eval:learning --model ollama:<name>`
  points the worker's OpenAI connector at Ollama's `/v1` on the host
  (`NESSIE_MODEL_BASE_URL`), with `modelContextWindowTokens` taken from the
  model's `num_ctx` so the 240-token tier applies. Host facts from the memory
  notes: Minis runs CPU-only unless `OLLAMA_IGPU_ENABLE=1`; that flag also
  unlocks `num_ctx` above 4,096; prefill numbers from short prompts are
  3–5× off, so the report records `prompt_eval_count` / `eval_count`. Heavy
  runs go to Maxis by default (`ondre@192.168.1.90`), never to Minis over
  SSH; post to the ChatterBox Resources board before and after.
- **Gold-memory floor (SML-01).** Arm B5 with the fixture's reference
  procedure as an always-loaded platform skill in the seeded org: if the
  small model fails with the perfect procedure, the gap is capability or
  tool scaffolding, and the fixture is marked `floor` for that model rather
  than counted against learning.
- **Format sweep (SML-02).** The same procedure rendered three ways —
  prose, seven-section with templates (n3's default), seven-section plus one
  worked example — as the gold memory; success and tokens per model. The
  winner for the small model becomes n3's default only if it does not lose
  on the frontier model (one mechanism).
- **Writer → reader (XMD-02, FX09).** Procedures extracted by
  `deepseek-flash` / `qwen3.8-27b` / `anthropic/claude-haiku-5.5` (the exact
  baseline routes of `docs/plans/2026-10-28-agent-reliability-and-skills/`)
  frozen, then read by the Ollama model under the 240-token tier; and the
  reverse. The memory channel for FX09 is bounded at 160 reader tokens as the
  pack specifies.
- **Completion review on local models** continues the main call's exact
  prefix (`local-ollama-agents.md:244-257`); the harness must not break that
  by injecting the memory block differently per lane — the block is a system
  message in the same position on every lane (n1).
- Report: `docs/plans/2026-11-03-agent-learning/reports/<date>-small-models.md`
  with the run manifest, per-fixture pass^k over 3 repeats, tokens, cost.

## Acceptance

The report exists with all four arms per fixture for at least one Ollama
model and one Ledger route; any format change to n3 is a separate PR citing
the report. No code path forks by model class.
