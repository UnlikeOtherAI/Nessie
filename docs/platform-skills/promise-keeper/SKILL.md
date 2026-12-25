---
name: promise-keeper
description: Define measurable brownfield engineering promises (faster, cheaper, safer) with objective oracles and wire real scheduled sweeps without blurring into greenfield product changes. Use when setting SLO/quality targets or running brownfield improvement passes.
---

# Keep brownfield engineering promises

Separate **brownfield promises** (existing systems staying fast, cheap, and safe under objective oracles) from **greenfield discovery** (new UX or contracts that require human taste and `grill-with-docs`).

## 1. Record measurable promises in Project `development.md`

Keep a short **Promises** block (3–6 lines) where each promise states:
- **Outcome:** Faster (latency, build time, bundle size), Cheaper (token/infra spend, query count), or Safer (zero unhandled crashes, test/lint pass, auth/tenancy invariants).
- **Objective oracle:** The exact command, metric, query, or `retro_run_traces` threshold that proves pass vs breach (never vague adjectives).
- **Autonomy boundary:** Reversible two-way-door fixes the CTO may draft a PR for vs one-way doors (schema, auth, billing, UX) that stop for human decision.

## 2. Wire real schedules — prose never schedules itself

Writing "check daily" in a doc runs nothing. To run recurring checks, ask a human to create a **Schedule trigger** in **Admin → Automations → Schedules and triggers** (or use `schedule_task` on an interactive turn if explicitly granted):
- **Breach check:** Inspect connected monitoring/crash tickets, failed verifications, and `retro_run_traces` against the project's oracles. Open or update a ticket only on an actual breach — stay silent when every promise holds.
- **Improvement & pruning pass:** Pick at most 1–2 concrete brownfield improvements. Set each a target against the measured starting value, as `to-tickets` describes, and run `retro` to retire stale rules (`correction_retire`) or graduate repeated rules into repo lints.

## 3. Never blur brownfield into greenfield

If fixing a breach changes user-facing workflows, product semantics, or external contracts, stop autonomous execution and route through `grill-with-docs` and `to-spec` first.
