# Finance menu icons

Before: `1a74bc3ff5c12ea78caa673d4d0b6aee5678a5ce`.
After: `77ba38d3dc` (full revision in `after-results.json`).

Images are attached to [PR #1621](https://github.com/UnlikeOtherAI/Nessie/pull/1621),
outside the repository.

Maxis / Windows, headless Chrome, ports 6494/6495. Matching theme and viewports:
1280 × 900 desktop and 390 × 900 phone. Captures crop to the changed menu only.
The shared menu has no Finance group heading and every row has an icon. The
desktop rail and phone tab both reach Finance and then Receipts. The restricted
desktop menu opens Clients. All flows pass without browser runtime errors.

Only the menu and its restricted state visibly change. Other Finance screens
and their data are unchanged. The fixture supplies sign-in state; live SSO,
native installation and financial backend behavior were not exercised.

Run `node admin/e2e/finance-mock/menu-run.mjs` with `FINANCE_EVIDENCE_DIR` outside
the worktree. `FINANCE_MENU_BASE=1` captures the baseline without asserting the
new presentation. The PR embeds each Before/After pair directly.
