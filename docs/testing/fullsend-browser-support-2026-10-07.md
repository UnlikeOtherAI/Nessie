# Full Send supporting browser checks — 2026-10-07

The primary acceptance is spontaneous task and feature selection from ordinary,
uncoached employee requests. These existing browser fixtures provide supporting
UI evidence only. They do not prove model tool selection, a real goal owner,
live provider execution, context quality, learning, or database persistence.
Live inference remains separately blocked by the Ledger Nessie runtime binding.
DeepWater was excluded from this tranche.

Tested source SHA: `d9d8060e79125c97db8ff25bd34a1e6a51f2ea3d`.
Host: Minis, Windows, dedicated `fullsend-goals-ui` worktree on
`codex/fullsend-sol-goals-ui`. All browser runs were headless and sequential on
paired ports 5894/5895. No API or database was started or mutated. Both ports were
free after the suites' existing server teardown. No production source or prompt
changes were needed.

| Existing command | Result | Exact coverage |
| --- | --- | --- |
| `pnpm --filter @nessie/admin test:e2e:goals` | PASS | At 1280/390px: conversation Pause/Resume, current revision in control requests, revoked-source Stop, ticket controls and Run as goal doorway, latest objective, no page errors or horizontal overflow. |
| `pnpm --filter @nessie/admin test:e2e:context-strategy` | PASS | Four rendered context states at each of 1280/390px: Standard default; Agent managed save and retention through Simple/Advanced switching; return to Standard; built-in and read-only selectors disabled with no writes. |
| `pnpm --filter @nessie/admin test:e2e:personal-todos` | PASS | Seven locales at 320px, full 320/390/430/1280px flows: one combined table, status/progress, pagination, standalone/template creation through one editor, source-to-template snapshots, template reuse/edit/archive, long instruction wrapping, dialog save reachability, detail reload/Back and administration scheduling controls. |

`NESSIE_AGENT_SETUP_E2E_FIXTURE=1` enabled the context fixture. Goals evidence
used `NESSIE_GOALS_ARTIFACTS_DIR`; to-do evidence used
`PERSONAL_TODOS_EVIDENCE`. The context harness writes to its existing screenshot
location. Its generic “cases 1–10” console line is not evidence that the full
agent-setup suite ran: `--context-only` explicitly excluded the creation,
settings and model-level suites. These viewport tests do not emulate touch input.

Setup used `pnpm install --frozen-lockfile --offline --ignore-scripts`, then
`pnpm exec turbo run build --filter=@nessie/admin^... --concurrency=2` to restore
required workspace exports. All nine build tasks were cache hits; no admin
production bundle or additional server/memory regression suite was run.

There are 43 screenshots: 2 goal, 16 context, and 25 to-do captures. Visual review
covered both goal widths, all four context states at both widths, and desktop /
390px to-do list, detail, editor, conversion and template views, plus the 320px
long-editor and scheduling views. The reviewed states fit their widths; context
choices and disabled states are visible; long instructions wrap; dialog bottom
actions and the template reuse doorway remain reachable. No functional failure
was observed in these existing gates.

The goals fixture does not mount the conversation composer or create a durable
goal. Context writes go to a stubbed API. To-do writes/reloads use a simulated
localStorage-backed client, not a live API/database; snapshot assertions prove
that fixture reusable instructions exclude source progress, notes and run state.
Server authorization and durable behavior need their separate evidence.

The compact handoff artifact folder is `tmp/fullsend-goals-evidence/` in the
assigned Mac worktree: `goals.log`, `context.log`, `todos.log`, setup/cache logs,
PNG folders `goals/`, `context/`, `todos/`, and `manifest.sha256`. The orchestrator
must archive this folder before removing the disposable worktree. Screenshot
artifacts are not committed as product source.
