---
name: to-tickets
description: Break an approved engineering spec into small vertical tracer-bullet tickets on the project board, each sized for one fresh coding session with clear acceptance checklists.
---

# Slice spec into tickets

- Slice **vertically** (end-to-end tracer bullets), not horizontally (all DB then all API then all UI).
- Size each ticket to finish cleanly inside one fresh coding session.
- Check the team's observed fleet models & providers (`dev_t3_readiness` / `dev_machines` if live quotas or providers are unclear) before naming specific model or cross-vendor review assignments — never assume a hardcoded stack.
- For wide refactors, sequence expand-and-contract steps explicitly.
- Create native board tickets (`ticket_create`) under the spec epic with concrete acceptance criteria, evals, and negative cases — never substitute Task Sets for board tickets.
- Note execution order and any blockers clearly so the developer can approve and drag the frontier into pickup.
