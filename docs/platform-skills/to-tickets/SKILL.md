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
4. **Respect tool grants:** Only call `ticket_create` on a live interactive person turn where your tool policy explicitly grants `ticket_create` (it is never available inside `ticket.work`). If you lack `ticket_create`, present the structured slice table and ask the developer to confirm or grant it.
5. **Confirm the slice plan** before starting autonomous implementation on multi-ticket epics.
