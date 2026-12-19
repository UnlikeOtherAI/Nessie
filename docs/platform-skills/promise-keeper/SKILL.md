---
name: promise-keeper
description: Define and run objective brownfield engineering promises (faster, cheaper, safer) with measurable oracles, clear cadences, and strict separation from greenfield discovery. Use when setting quality/SLO targets or running continuous improvement sweeps.
---

# Keep brownfield engineering promises

Separate **brownfield promises** (existing systems that must stay fast, reliable, cheap, and safe) from **greenfield discovery** (new product features that require human taste and grilling).

## 1. Write measurable promises in Project `development.md`

Keep a short **Promises** section (3–6 lines) where every promise names:
- **Outcome:** Faster (latency, build time, bundle size), Cheaper (token/infra spend, query cost), or Safer (zero unhandled crashes, test coverage, auth/tenancy invariants).
- **Objective oracle:** The exact command, metric, query, or monitoring view that proves pass vs breach (no vague adjectives like "fast" or "clean").
- **Autonomy boundary:** What the CTO may fix and open a PR for automatically (two-way doors with deterministic verification) vs what must stop for human approval (one-way doors: schema, auth, billing, UX changes).

## 2. Operating cadence

- **Continuous / per-PR:** Guard promises with deterministic repo checks (tests, lint, bundle budgets, typecheck) before review.
- **Daily brownfield check:** Inspect connected monitoring, crash reports, and failed CI/evals against the project's promises. Open or update a ticket only on an actual breach — post nothing when every promise holds.
- **Weekly improvement pass:** Pick at most 1–2 highest-leverage brownfield improvements (flaky test, hot slow query, recurring Sentry error, dead code, or bundle bloat) that improve an objective oracle, slice as one small ticket, and prove the before/after delta.
- **Monthly rule pruning:** Review Team + Project `development.md` and remembered corrections (`correction_list`). Retire obsolete workarounds, merge overlapping rules, and graduate repeated prose rules into mechanical repo checks.

## 3. Never blur brownfield into greenfield

If fixing a breach requires changing user-facing workflows, product semantics, or external contracts, stop the autonomous loop and route it through `grill-with-docs` and `to-spec` for human decision first.
