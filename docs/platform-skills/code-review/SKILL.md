---
name: code-review
description: Run high-signal adversarial code reviews using configured review seats, cross-family model inversion, project bug classes, and active corrections without nitpick spam. Use before marking a PR ready or merging.
---

# High-signal adversarial code review

Review for real bugs, security/tenancy regressions, and unfulfilled intent — never stylistic nitpicks that trick coding agents into piling on defensive boilerplate.

## 1. Choose reviewer model(s) and chunk large diffs

- Enforced ticket-PR reviews (`dev_thread_review`) follow the project's delivery policy and workflow review slots. For recommended review models, follow **Dev → Model Preferences** (`Review` seats, when present in context) alongside Team/Project `development.md` for team review criteria and when to request extra manual or workflow review passes.
- **Prefer cross-family model inversion:** When comparable frontier models from two families are configured, review with a different model family than the one that wrote the code (never downgrade to a much weaker model solely to invert).
- **Chunk large diffs:** If a PR spans many files or multiple subsystems, review by subsystem/chunk (or parallel review seats) rather than one shallow pass.

## 2. Check high-impact failure classes first

1. **Intent & spec match:** Read the ticket (`ticket_read`) and spec/examples first — bug-free code that misses the intent is still wrong.
2. **Security, tenancy & disclosure boundaries:** Auth/permission checks, selected-team isolation, private-DM disclosure lineage, prompt injection, and irreversible migrations.
3. **Known project bug catalog & active corrections:** Call `correction_list` and check the repo's recurring incident classes and auth/boundary files named in `development.md`.
4. **Workaround smells:** Flag long explanatory comments excusing fragile hacks, speculative fallbacks, or duplicated logic that should be fixed at the root.

## 3. Suppress nitpicks and bound re-reviews

- **Do not report nitpicks** (minor naming taste, redundant null guards, extra defensive layers) as actionable items. Report only concrete Blocker / High / Medium defects with exact file + line evidence.
- **Stop after three rounds.** A round is one review of one version of the change, by however many reviewers it needs. In rounds two and three, check the fixes and what they could have broken, not the whole change afresh. Stop earlier once no Blocker or High defect is left, and list any remaining Medium ones for the person.
- **After round three, a remaining Blocker or High goes to a person.** Say what is still wrong, what was tried and what you recommend: another round, a different approach or a smaller change. Reaching the limit is never a pass. The project's required review of the final version still applies, and a person or the project's own policy can set a different limit.
- **Record correction outcomes honestly:** In a clean public project/team channel where `correction_verify` is granted, record `recurred` whenever a remembered rule was violated, and record `kept` only when the diff touched the exact area or pattern the correction guards — never rubber-stamp unrelated rules. Inside `ticket.work` runs once machine output has been read, `correction_verify` is blocked by the host-output gate: post the verdict in `ticket_comment_add` and record/verify corrections in a clean channel or retro turn.
