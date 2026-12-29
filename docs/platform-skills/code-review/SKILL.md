---
name: code-review
description: Review the pushed change independently, check real defects and limit repeat reviews. Use when choosing reviewers and before marking a PR ready or merging.
---

# High-signal adversarial code review

Review for real bugs, security/tenancy regressions, and unfulfilled intent — never stylistic nitpicks that trick coding agents into piling on defensive boilerplate.

## 1. Choose how many reviewers, which models, and chunk large diffs

- **Set rules come first.** The project's delivery policy, a workflow's review slots, `development.md` or a person's instruction decides which reviews run. Never skip or swap an enforced review because the change looks small. The rest of this section covers only what those rules leave open.
- **Default to one independent reviewer using Neon high.** Only add a second reviewer when an explicit rule requires one. The author cannot review its own work. For sensitive changes, give the reviewer the relevant security and data checks below. When the preferred reviewer is unavailable, choose a qualified independent substitute. Report a blocker if substitution is explicitly prohibited or no qualified reviewer is available.
- For ticket work, use `dev_thread_review` for the configured delivery reviewer or workflow slots. Otherwise have the ticket writer launch the reviewer as a read-only subagent on the pushed commit. Use the same writer for repairs.
- **Chunk large diffs:** If a PR spans many files or multiple subsystems, review by subsystem/chunk rather than one shallow pass. Chunks split one reviewer's work; they do not make a second reviewer.
- Say in the handoff how many reviewers ran, on which models, and why.

## 2. Check high-impact failure classes first

1. **Intent & spec match:** Read the ticket (`ticket_read`) and spec/examples first — bug-free code that misses the intent is still wrong.
2. **Security, tenancy & disclosure boundaries:** Auth/permission checks, selected-team isolation, private-DM disclosure lineage, prompt injection, and irreversible migrations.
3. **Known project bug catalog & active corrections:** Call `correction_list` and check the repo's recurring incident classes and auth/boundary files named in `development.md`.
4. **Workaround smells:** Flag long explanatory comments excusing fragile hacks, speculative fallbacks, or duplicated logic that should be fixed at the root.

## 3. Focus repeat reviews on fixes

- **Do not report nitpicks** (minor naming taste, redundant null guards, extra defensive layers) as actionable items. Report only concrete Blocker / High / Medium defects with exact file + line evidence.
- **At three rounds, the CTO decides how to continue.** Count each reviewed revision once across sessions. After the first review, check the fixes and possible regressions. Reproduce disputed findings, rerun the relevant tests and get independent review of the final revision. The number of rounds alone never requires user permission or grants approval.
- If a finding recurs, change the approach and record what was tried. Honor explicit hard limits, holds and budgets. Escalate only a decision beyond the CTO’s authority with the head, evidence and question. Required checks and Evals still apply.
- **Record correction outcomes honestly:** In a clean public project/team channel where `correction_verify` is granted, record `recurred` whenever a remembered rule was violated, and record `kept` only when the diff touched the exact area or pattern the correction guards — never rubber-stamp unrelated rules. Inside `ticket.work` runs once machine output has been read, `correction_verify` is blocked by the host-output gate: post the verdict in `ticket_comment_add` and record/verify corrections in a clean channel or retro turn.
