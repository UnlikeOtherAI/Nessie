---
name: codebase-design
description: Keep modules cohesive, reuse canonical Nessie surfaces and predicates, and avoid duplicating logic or bloating files before implementing new code. Use before designing new services, schemas, or UI screens.
---

# Design cohesive, non-duplicated code

Before adding a new file, query, or UI component, check what already exists so you never fork a canonical surface or predicate.

1. **Find the canonical owner first:** Read Project `development.md` (including its auth/tenancy boundary files) and search the repo (`rg`) for existing schemas, visibility/team predicates, hooks, and UI primitives. Reuse or parameterize them instead of writing a second copy.
2. **Design around deep modules and crisp boundaries:** Keep pure decision/derivation logic separate from DB/HTTP I/O so both unit tests and real DB integration tests stay fast and clear. Keep files cohesive and under repo size caps (split by responsibility, never into `-helpers` dumps).
3. **Guard invariants structurally:** Prefer TypeScript types, Zod schemas, database constraints, and lint rules over prose comments or runtime heuristics. Never use regex or keyword lists to judge natural-language intent or classify arbitrary labels.
4. **Check Chesterton's Fence:** Before deleting or bypassing an existing guard, policy lock, or disclosure check, read its tests or docs (`kb_search` / repo `docs/standards/`) to understand what incident it prevents.
5. **Stop and escalate one-way doors:** If a clean design requires a breaking schema migration, new external dependency, or cross-team contract change, pause and align via `grill-with-docs` / `to-spec` first.
