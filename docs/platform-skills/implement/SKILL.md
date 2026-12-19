---
name: implement
description: Supervise a single ticket implementation in a fresh coding session using auto-loaded team and project development.md guidelines plus remembered corrections, TDD, and verification before review.
---

# Implement a ticket

1. **Ground first:** Read the ticket, its linked spec, the auto-loaded team + project `development.md` guidelines (project overrides team), any retrieved past corrections, and the team's observed fleet models/providers (call `dev_t3_readiness` or `dev_machines` if live provider/quota details are needed).
2. **Brief one fresh coding session (`coding_session_start`):** Include the goal, acceptance criteria, agreed seams, and required checks (team/project `development.md` and remembered corrections attach automatically). When briefing TDD or PR structure, read [TDD inside coding sessions](references/tdd.md) or [Pull request brief](references/pr.md).
3. **Stay focused:** Let the coding session edit, run focused tests, and iterate inside its worktree; post a brief ticket update and wait for session wake.
4. **Verify before handoff:** Call `coding_session_review` after the final change. Never claim a session started, tests passed, or a PR merged without tool evidence.
5. **Respect merge danger:** Follow the team's review and merge rules in `development.md`; park one-way doors (migrations, auth, billing, policy) in Review for a person.
