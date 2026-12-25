# PR Hygiene, Two-Way Doors, and Anti-Slop Verification

1. **Anti-Slop rule:** Never open a PR that costs the reviewer more effort to understand than you spent producing it. Keep diffs tight, self-reviewed, and free of unrelated edits or speculative fallbacks.
2. **Stack large features as two-way doors:** Split large work into small, reversible PRs (shared refactor → additive migration/API → feature-flagged or isolated UI → cutover) so human attention concentrates on one-way doors (schemas, auth, billing, external contracts). Use feature flags only when the repo already has a flag mechanism.
3. **Prove it actually works:** Run the repo's exact lint, typecheck, and changed-scope tests (including real DB tests where applicable). For UI changes, verify the changed flow and any affected Critical User Flows from `development.md` on both desktop and mobile viewports.
4. **Lead with concrete proof:** State what changed, why, the exact commands/flows verified, any remaining limitations or one-way doors, and Before/After screenshots when UI changed.
5. **Keep a batch findable:** When a PR belongs to a tagged batch of tickets, start its title with the same tag, for example `[LOAD]`. If the PR is opened for you with a fixed title (`dev_thread_publish` does this), leave the title alone: the tag on the ticket is enough.
6. **Respect repo merge rules:** Never bypass merge queues or self-merge when `development.md` or repo policy requires review or CI queue promotion.
