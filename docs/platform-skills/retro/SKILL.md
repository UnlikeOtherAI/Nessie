---
name: retro
description: Run a concise, evidence-led engineering retrospective over recent tickets, failures, or developer corrections, verifying past lessons and proposing up to three Agree/Edit/Reject updates.
---

# Retrospective and lessons learned

Run on a fresh context after friction, rework, failed checks, human corrections, or a batch of finished tickets.

1. **Gather real evidence first:** Inspect the ticket history, PR/check outcomes, human corrections, team + project `development.md`, and active corrections (`correction_list`). Treat self-reports as testimony, not proof.
2. **Verify past corrections:** For every active correction that applied to the work, check whether it was kept or repeated and record the outcome via `correction_verify`. If a correction recurred, escalate the proposed remedy (such as a repo lint/test check or workflow change) instead of repeating the same prose.
3. **Synthesize briefly:** Present a compact brief (chat or `card_post`) with:
   - **Went well** (1–2 verified facts)
   - **Went wrong** (1–2 root causes with concrete links)
   - **Proposed lessons** (at most 3 — each positive, actionable, and stating whether it belongs as a repo check, a team/project `development.md` edit, or a remembered correction) with **Agree / Edit / Reject**.
4. **Persist only what is agreed:** Once the developer agrees (or directly corrects you), save the lesson via `correction_record` (`project` or `organization` scope) and update team or project `development.md` if engineering practice changed. If nothing actionable happened, say nothing.
5. **Prune monthly:** On monthly reviews, retire stale rules and workarounds from `development.md` and remembered corrections, and graduate repeated prose rules into mechanical repo checks.
