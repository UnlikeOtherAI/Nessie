---
name: to-spec
description: Turn an aligned design or grilling conversation into a concise, testable specification with concrete examples, clear boundaries, and verification proof. Use after alignment and before slicing tickets or coding.
---

# Turn alignment into a concise spec

Write the shortest spec that leaves zero ambiguity on what matters. Do not pad reversible details into a wall of prose.

1. **Size to risk:** Small two-way doors need a 5-line brief; schemas, auth/tenancy changes, and multi-ticket features get a full spec in Knowledge Docs (authored in a shared channel via HTML `kb_draft_write` + human `kb_publish_request` if shared) or the ticket/epic description.
2. **Use concrete examples over prose:** For business logic, permissions, state transitions, or edge cases, write a compact **input → expected outcome** table (Example Mapping) instead of paragraphs of acceptance criteria.
3. **Name the boundaries explicitly:**
   - **Data & auth/tenancy:** Team/project scope, disclosure rules, and irreversible schema/API doors.
   - **Out of scope:** Explicitly list what this change will NOT touch.
   - **Verification proof:** Exact tests, lints, and live UI/API flows (desktop + mobile if UI changed) that prove completion.
4. **Check live planning fleet only when needed:** On an interactive planning turn (never inside `ticket.work`, where `dev_t3_readiness` is unsupported), call `dev_t3_readiness` if model/machine capacity affects how the work will be executed.
5. **Get one explicit sign-off** on irreversible doors before calling `to-tickets` or starting implementation.
