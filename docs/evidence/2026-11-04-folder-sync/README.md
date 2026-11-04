# Folder sync delivery

Folder sync covers the signed API, local reconciliation, Windows/macOS controls,
and the Computers and Documents entry points. The current contract is the
[folder sync standard](../../standards/folder-sync.md).

No production mirror of real documents was enabled for these checks. The
signed-in owner’s approval and real-data verification remain in the
[runbook](../../testing/folder-sync-verification.md).

The [hands-on local run](hands-on.md) used real browser clicks, a paired daemon
and actual files. It found and fixed missing inference attribution for personal
document writes and delayed local turn-off while idle. The same queued edit
recovered after the server fix; the final client settled Off within 4.4 seconds.

| Check | Host | Result |
|---|---|---|
| Full engine, matrix and simulator gate | Windows Minis; Maxis disk was saturated | 304 passed, 0 skipped; 55 known seeds and 32 random runs |
| Signed wire and conflict-choice contracts | Windows Minis | 37 passed, 0 skipped |
| Move-dependency regressions | Windows Minis | 10 passed, including folder cycles, dirty children and colliding space names |
| Knowledge journal and projections | Windows Maxis + dedicated Postgres | 46 passed, 0 skipped |
| Sync management service | Windows Maxis + dedicated Postgres | 37 passed, 0 skipped |
| Multipart file storage | Windows Maxis + dedicated Postgres | 3 passed, 0 skipped |
| Expanded API/compatibility gate | Windows Maxis + dedicated Postgres | 28 passed, 0 skipped |
| Admin state and doorway unit gate | Windows Maxis | 7 passed, 0 skipped |
| Admin browser journey | Headless Edge on Windows Maxis | Desktop 1280 px and phone 390 px passed; 35 screenshots |
| Windows native tray | Windows Maxis | 53 passed |
| macOS native app/Core | dictator, Xcode 27.1 | 119 passed; strict SwiftLint: 50 files, 0 violations |
| Shared native console | Headless Chromium on Windows Minis | 210 state screenshots across seven locales at 390/1280 px; action/dialog checks on both native bridges at both widths |
| Translation lint | Windows Minis | en-GB, en-US, cs, de, fr, it and es passed |

The repeat engine run used `1c45297278` with the idle-test read/stop ordering
correction described in the hands-on record. The initial expanded API gate ran
at `629e0c05f5`; the later 15-suite compatibility gate passed 61 cases on
Minis at `4818087d54`. Native Swift and
Rust sources have not changed since the tested `b9fbc4fabd` revision. Their
shared console assets were checked again after the copy correction.
The final browser journey ran at `b862c1b2c9`, including the pending-choice
acknowledgment, stale-choice refusal, deletion brake and pause/disable flows.
The permanent API gate also includes the existing executor lease, session,
review and promotion routes, agent-home provisioning, and publication/move
revision regressions. The PR checks record the final full API result.

The archived plan proposed 2,000 virtual-filesystem simulator runs in under
60 seconds. That performance target was not demonstrated. The implemented
simulator exercises real filesystems: the full gate above includes 55 known
seeds and 32 random runs, with additional focused regressions for failures
found during completion. These results do not claim the original benchmark.

## Screenshot coverage

The five Before/After pairs use the actual base `2c7b7cad05` and the final
frontend against matching fixture data, theme and viewport: computer Overview
at both widths, the Documents footer at desktop width, and the Computers list
at both widths. The Documents chip is hidden at phone width.

The Sync tab, sync alerts and native Sync console have no base equivalent.
Their materially different states are recorded at both widths, including
native existing-files and deleted-files dialogs. The 63 fixture screenshots
and five additional real-daemon Sync screenshots are embedded in the PR's
labelled Before/After tables; unchanged journey screens are omitted.

The local-mode browser fixture uses a schema-checked projection of its persisted
alert because live UOA alert-reader authority is unavailable there. The real
Postgres API gate checks ownership, selected-team isolation, privacy and alert
lifecycle. The browser checks the rendered text and its link to Sync.

The initial design and research are archived under `docs/done/`. All local
folder-sync branch tips were included in the integration branch. The original
Claude worktrees remain preserved: their ignored evidence and ownership have
not been established as disposable. Verification logs live outside the Maxis
worktrees at `D:/BuildArtifacts/nessie/finish-folder-sync`.
