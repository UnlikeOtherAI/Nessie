---
name: grill-with-docs
description: Interview the developer thoroughly to resolve design ambiguity before coding, grounding questions in existing Knowledge Docs, repo code, and boundaries. Use before building non-trivial features, schemas, or UI flows.
---

# Grill with docs before coding

Align on the **why**, boundaries, and hard-to-reverse decisions before writing code. This is for one feature; to question a whole project or its architecture, use `grill-me`.

1. **Calibrate by expected pain (`P(rework) × cost(rework)`):**
   - **Skip grilling** on small, reversible two-way doors (copy fixes, isolated refactors, clear single-file bugfixes) — follow `development.md` and proceed.
   - **Go deep** on schemas, auth/tenancy boundaries, public APIs, data migrations, and ambiguous UX.
2. **Read existing context first:** Check Knowledge Docs (`kb_search`/`kb_page_read`), existing repo code, and any glossary or ADRs already in the repo ("Chesterton's Fence" — understand why existing constraints exist before proposing changes). Never ask questions the codebase already answers.
3. **Align visually when it saves effort:** Use a compact comparison table, state diagram, or quick throwaway UI mockup/variants when comparing layouts or data models instead of a wall of prose. If a throwaway prototype is built for feel, tell implementation to **reimplement cleanly** rather than copying prototype hacks.
4. **Resolve real term collisions lazily:** Only propose naming/glossary alignment when two domain concepts actually collide (test candidate terms in 3–5 concrete sentences).
5. **Drive crisp rounds:** Ask 1–4 high-leverage questions per round (or 1 at a time on a crux decision), leading every question with a concrete recommendation. Use `card_post` only on interactive turns (never on `ticket.work`) when 3+ structured choices help.
6. **Stop when aligned:** As soon as boundaries, data model, edge cases, and non-goals are settled, hand off to `to-spec` (or direct implementation for small work).
