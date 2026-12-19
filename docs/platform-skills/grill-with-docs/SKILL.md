---
name: grill-with-docs
description: Align on ambiguous engineering requirements before coding by interviewing the developer branch by branch with recommended answers and recording shared domain terms or ADRs in Project Docs.
---

# Grill with docs

Use before writing code when requirements, boundaries, or domain terms are unclear.

1. **Explore first:** Inspect the repo, auto-loaded team and project `development.md`, Project Docs (Glossary, Decisions/ADRs), and open tickets so you never ask facts you can verify.
2. **Grill one frontier at a time:** Group independent open decisions into 1–4 concise questions (chat or `card_post`). Lead each with your recommended answer so a short confirmation accepts it.
3. **Domain language:** Challenge vague or overloaded terms with concrete scenarios. Draft glossary updates or a short ADR (`kb_draft_write` + `kb_publish_request`) only for surprising, hard-to-reverse trade-offs.
4. **Stop when aligned:** Small reversible changes go straight to implementation; larger work goes to `to-spec`.
