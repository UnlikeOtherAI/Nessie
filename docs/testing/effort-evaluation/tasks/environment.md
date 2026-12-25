
---

Environment notes for this checkout:

- Dependencies are installed. There is no network access, database, Docker or browser, and Builderella is unavailable, so run focused checks here. Database tests skip.
- Run one test file from its package directory: `node --test --import tsx <file>`.
- Packages import each other from `dist/`. After editing `packages/*/src`, run `node .eval/build-packages.mjs` from the repository root (about two seconds).
- Type-check a single package only if you need to: `node_modules/.bin/tsc -p <package>/tsconfig.json --noEmit`.
- Do not commit, push, open a pull request, add release notes or load skills for those steps. Leave your work as uncommitted changes in this checkout.
- Work on your own until the task is done. Nobody will answer questions.
