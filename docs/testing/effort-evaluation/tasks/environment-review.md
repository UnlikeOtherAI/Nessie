
---

Environment notes for this checkout:

- `HEAD` is the candidate and `HEAD~1` is the base. `git diff HEAD~1 HEAD` is the whole change; there is no other history.
- This is a read-only review. Do not edit tracked files, commit or push.
- Dependencies are installed. There is no network access, database, Docker or browser, and Builderella is unavailable. Database tests skip.
- You may run one test file at a time from its package directory: `node --test --import tsx <file>`.
- Work on your own until the review is done. Nobody will answer questions.

Check every finding against the code and drop the ones you cannot support. Report a ranked, numbered list. For each finding give a severity (blocker, major or minor), file and line, a concrete failure scenario, its consequence and a suggested fix. Say so plainly if there are no blockers.
