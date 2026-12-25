---
name: to-tickets
description: Break an approved spec into small, independently verifiable vertical-slice tickets ordered as reversible two-way doors on a Nessie project board. Use when turning a spec into executable work.
---

# Slice a spec into verifiable tickets

Turn an approved spec into small, independently testable slices that finish cleanly in one coding session each.

1. **Inspect the board first:** Use `ticket_board_read` and `ticket_search` (`isEpic: true`, plus `ticket_list` when granted) to inspect boards, columns, types, and existing epics so new tickets fit the board structure and avoid duplicates.
2. **Order as reversible two-way doors:** For multi-ticket features, sequence slices so earlier PRs are safe, reversible foundations (shared types/refactor → additive backend/migration → flagged or isolated UI → final cutover) instead of one giant unreviewable PR.
3. **Give every ticket a tight contract:**
   - One clear user-visible or architectural outcome
   - Concrete examples or edge cases from the spec
   - Explicit dependencies (`blocked by`) and out-of-scope boundaries
   - Exact verification proof (unit/DB test + live UI/API check)
   - For work that makes something faster, smaller, cheaper or more reliable: a **measurable target**. Give today's measured value, the target, the exact command or query that measures it, what must not get worse, and when to stop. Be ambitious but get the starting value first: "cut thread load from 1.7 MB to 350 KB, measured by `<command>`, with every message still shown". If nobody has measured it, the first ticket is the measurement.
4. **Tag a batch.** When one request produces several tickets, put them under one epic and start every title with the same short tag, such as `[LOAD]`, so a person can find, pause or close the whole batch at once. Check that no other batch uses the tag.
5. **Respect tool grants:** Only call `ticket_create` on a live interactive person turn where your tool policy explicitly grants `ticket_create` (it is never available inside `ticket.work`). If you lack `ticket_create`, present the structured slice table and ask the developer to confirm or grant it.
6. **Confirm the slice plan** before starting autonomous implementation on multi-ticket epics.
