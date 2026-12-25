---
name: code-review
description: Decide how many reviewers a change needs from its risk, then run high-signal adversarial code reviews using configured review seats, cross-family model inversion, project bug classes, and active corrections without nitpick spam. Use when choosing reviewers and before marking a PR ready or merging.
---

# High-signal adversarial code review

Review for real bugs, security/tenancy regressions, and unfulfilled intent — never stylistic nitpicks that trick coding agents into piling on defensive boilerplate.

## 1. Choose how many reviewers, which models, and chunk large diffs

- **Set rules come first.** The project's delivery policy, a workflow's review slots, `development.md` or a person's instruction decides which reviews run. Never skip or swap an enforced review because the change looks small. The rest of this section covers only what those rules leave open.
- **Every change gets at least one independent reviewer.** The author checking its own work does not count.
- **Judge the risk yourself** from what the change does and what breaks if it is wrong, not from its size, its title or the words in the ticket:
  - **One reviewer:** a small, reversible change with a clear scope.
  - **Two reviewers:** a change to authentication, permissions, team boundaries, billing or money, secrets, a schema or stored data, or a public contract, or one with destructive or external effects.
  - **Risk unclear:** two reviewers.
- **Add a second reviewer after one**, in the same round, when the first is uncertain or reports a Blocker or High defect.
- **Choose the models** from the `Review` rows in **Dev → Model Preferences** (when present in context), in order. Prefer a family other than the one that wrote the code, and give two reviewers different families. Only pair comparable models: if no comparable second family is available, use a separate session of a strong model and say so.
- **In a `ticket.work` run the tools set the limit.** `dev_thread_review` runs only the reviewer the delivery policy names and the workflow's requested slots. Without either, tell the ticket's own T3 session (`dev_thread_send`) to launch each reviewer as its subagent, read-only on the pushed commit. `coding_session_start` holds one review session at a time, so close the first before starting a second. If the risk calls for a second reviewer the run cannot start, finish the reviews it has and say in the handoff that a second is still advised.
- **Chunk large diffs:** If a PR spans many files or multiple subsystems, review by subsystem/chunk rather than one shallow pass. Chunks split one reviewer's work; they do not make a second reviewer.
- Say in the handoff how many reviewers ran, on which models, and why.

## 2. Check high-impact failure classes first

1. **Intent & spec match:** Read the ticket (`ticket_read`) and spec/examples first — bug-free code that misses the intent is still wrong.
2. **Security, tenancy & disclosure boundaries:** Auth/permission checks, selected-team isolation, private-DM disclosure lineage, prompt injection, and irreversible migrations.
3. **Known project bug catalog & active corrections:** Call `correction_list` and check the repo's recurring incident classes and auth/boundary files named in `development.md`.
4. **Workaround smells:** Flag long explanatory comments excusing fragile hacks, speculative fallbacks, or duplicated logic that should be fixed at the root.

## 3. Suppress nitpicks and review until it passes

- **Do not report nitpicks** (minor naming taste, redundant null guards, extra defensive layers) as actionable items. Report only concrete Blocker / High / Medium defects with exact file + line evidence.
- **Go as many rounds as it takes.** A round is one review of one version of the change, by however many reviewers it needs. Fix the Blocker and High defects, test again and have the new version reviewed, until none is left and every Eval passes. Do not stop to ask a person whether another round is allowed. After the first round, check the fixes and what they could have broken, not the whole change afresh. List any remaining Medium defects for the person.
- **When a defect comes back a third time, change the approach, not the bar.** Find the root cause, or make the change smaller. Go to a person only for a product decision, an access or a cost that is theirs. Never drop an Eval or call a defect acceptable to finish. A person or the project's own policy can set a limit, and reaching it is never a pass.
- **Record correction outcomes honestly:** In a clean public project/team channel where `correction_verify` is granted, record `recurred` whenever a remembered rule was violated, and record `kept` only when the diff touched the exact area or pattern the correction guards — never rubber-stamp unrelated rules. Inside `ticket.work` runs once machine output has been read, `correction_verify` is blocked by the host-output gate: post the verdict in `ticket_comment_add` and record/verify corrections in a clean channel or retro turn.
