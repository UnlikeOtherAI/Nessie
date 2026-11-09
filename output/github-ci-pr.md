## Summary

Failing CI reads the selected team's GitHub app connection. It no longer requests GitHub data from connected computers.

- Show a Documents-style empty state with a generated transparent octopus and “Just connect to GitHub”. The button opens the existing Apps connection review.
- Follow only repositories explicitly chosen by the person. Save repository choices, the per-repository limit and sorting in this browser, separately for each organisation, team and person. Start at three failing pull requests per repository, with a configurable limit of 1–20.
- Recheck current app access and credentials around provider reads. Refuse results after access changes, and keep incomplete reads distinct from clear CI.
- Stop computer-side GitHub probing and discard legacy CI monitor fields on the server. Keep the optional wire field so existing installed versions can still send signed snapshots.
- Translate the new interface into all seven supported locales and document the browser preference and connector contracts.

The collector removal is in [nessie-executor #33](https://github.com/UnlikeOtherAI/nessie-executor/pull/33). Merge that dependency before this PR.

## Testing

On Maxis (Windows), with an isolated migrated PostgreSQL database for the database gates:

- Focused Turbo lint, typecheck and production build passed for API, admin and executor-manage. Final UI review fixes are covered by the admin gate.
- Admin/API `test:github-ci`: 12 tests passed, including selected-team access and in-flight connection, credential and membership changes.
- API/executor-manage `test:computer-data`: 32 tests passed, including legacy CI removal from stored and returned monitor data.
- Public collector source gates under Node 22.23.4: lint, typecheck, build and 56 computer-data tests passed. A real Windows monitor sample contained no CI field.
- Headless `test:e2e:failing-ci` passed at 1280 and 390 px, including coarse-pointer phone controls, 44 px Retry targets, the actual menu doorway, repository choices, per-repository limits, all sorts, reload persistence, team separation, empty selection and recovery. Entering CI caused no computer monitor reads.
- Translation, navigation, layer, breakpoint, release-note, test-glob, local-state, screenshot and native-input guards passed.

The initial empty state contains its repository action. All seven locales name the limited unit as pull requests and explain that partial results may be incomplete.

The browser fixture exercises the production page and hooks over GitHub response fixtures. It does not verify a live GitHub OAuth account or an installed computer upgrade.

## Screenshots

Base: `0150ebe4cf44af4ef0b89b3e021b3223c8a01268`. Light theme, 900 px viewport height, 1280 px desktop and 390 px coarse-pointer phone widths. Screenshots cover the changed Failing CI states. The existing Apps flow and sidebar are unchanged.

| Before | After |
| --- | --- |
| **No connection · 1280 px**<br>![Before: No connection · 1280 px](./before/ci-disconnected-1280.png) | **No connection · 1280 px**<br>![After: No connection · 1280 px](./after/ci-disconnected-1280.png) |
| **No connection · 390 px**<br>![Before: No connection · 390 px](./before/ci-disconnected-390.png) | **No connection · 390 px**<br>![After: No connection · 390 px](./after/ci-disconnected-390.png) |
| **Failing CI list · 1280 px**<br>![Before: Failing CI list · 1280 px](./before/ci-connected-1280.png) | **Failing CI list · 1280 px**<br>![After: Failing CI list · 1280 px](./after/ci-connected-1280.png) |
| **Failing CI list · 390 px**<br>![Before: Failing CI list · 390 px](./before/ci-connected-390.png) | **Failing CI list · 390 px**<br>![After: Failing CI list · 390 px](./after/ci-connected-390.png) |
| **No followed repositories · 1280 px**<br>New GitHub app state; no prior equivalent. | **No followed repositories · 1280 px**<br>![After: No followed repositories · 1280 px](./after/ci-choose-1280.png) |
| **No followed repositories · 390 px**<br>New GitHub app state; no prior equivalent. | **No followed repositories · 390 px**<br>![After: No followed repositories · 390 px](./after/ci-choose-390.png) |
| **Repository picker · 1280 px**<br>New GitHub app state; no prior equivalent. | **Repository picker · 1280 px**<br>![After: Repository picker · 1280 px](./after/ci-picker-1280.png) |
| **Repository picker · 390 px**<br>New GitHub app state; no prior equivalent. | **Repository picker · 390 px**<br>![After: Repository picker · 390 px](./after/ci-picker-390.png) |
| **GitHub read failed · 1280 px**<br>New GitHub app state; no prior equivalent. | **GitHub read failed · 1280 px**<br>![After: GitHub read failed · 1280 px](./after/ci-read-error-1280.png) |
| **GitHub read failed · 390 px**<br>New GitHub app state; no prior equivalent. | **GitHub read failed · 390 px**<br>![After: GitHub read failed · 390 px](./after/ci-read-error-390.png) |
| **Reconnect account · 1280 px**<br>New GitHub app state; no prior equivalent. | **Reconnect account · 1280 px**<br>![After: Reconnect account · 1280 px](./after/ci-reconnect-1280.png) |
| **Reconnect account · 390 px**<br>New GitHub app state; no prior equivalent. | **Reconnect account · 390 px**<br>![After: Reconnect account · 390 px](./after/ci-reconnect-390.png) |
| **Unsupported GitHub app · 1280 px**<br>New GitHub app state; no prior equivalent. | **Unsupported GitHub app · 1280 px**<br>![After: Unsupported GitHub app · 1280 px](./after/ci-unsupported-1280.png) |
| **Unsupported GitHub app · 390 px**<br>New GitHub app state; no prior equivalent. | **Unsupported GitHub app · 390 px**<br>![After: Unsupported GitHub app · 390 px](./after/ci-unsupported-390.png) |
| **Connection read failed · 1280 px**<br>New GitHub app state; no prior equivalent. | **Connection read failed · 1280 px**<br>![After: Connection read failed · 1280 px](./after/ci-error-1280.png) |
| **Connection read failed · 390 px**<br>New GitHub app state; no prior equivalent. | **Connection read failed · 390 px**<br>![After: Connection read failed · 390 px](./after/ci-error-390.png) |
| **No failing checks · 1280 px**<br>New GitHub app state; no prior equivalent. | **No failing checks · 1280 px**<br>![After: No failing checks · 1280 px](./after/ci-clear-1280.png) |
| **No failing checks · 390 px**<br>New GitHub app state; no prior equivalent. | **No failing checks · 390 px**<br>![After: No failing checks · 390 px](./after/ci-clear-390.png) |
| **Incomplete checks · 1280 px**<br>New GitHub app state; no prior equivalent. | **Incomplete checks · 1280 px**<br>![After: Incomplete checks · 1280 px](./after/ci-partial-1280.png) |
| **Incomplete checks · 390 px**<br>New GitHub app state; no prior equivalent. | **Incomplete checks · 390 px**<br>![After: Incomplete checks · 390 px](./after/ci-partial-390.png) |
