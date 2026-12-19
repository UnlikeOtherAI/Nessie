---
name: to-spec
description: Turn aligned engineering design decisions into a concise Project Docs specification with user stories, agreed test seams, and out-of-scope boundaries before slicing tickets.
---

# Write a specification

Synthesize decisions already agreed in grilling — do not re-interview settled questions.

Draft a Project Knowledge Document (`kb_draft_write` + `kb_publish_request`) containing:
1. **Problem & outcome:** Why this matters and what a person can reach when done.
2. **User stories & behavior:** Observable flows, edge cases, and explicit **Out of scope**.
3. **Key decisions & module seams:** Interfaces, boundaries, and highest-leverage test seams (avoid brittle file paths or code snippets).
4. **Risk & verification:** One-way vs two-way doors and what proof closes the work.

Confirm the test seams with the developer before slicing tickets.
