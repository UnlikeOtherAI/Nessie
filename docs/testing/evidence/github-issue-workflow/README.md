# GitHub repository workflow evidence

The owning surface is the project board. Board settings → Connected sources →
Connect a source is the entry point; Open board returns to the resulting workflow.

Before: `63361d150fecf72d6d53a0eb2578f6ac3a567bfd`.
After: `bb4c01f9de9477d5507dc67082b2e374bca1919f` (the final implementation;
this evidence commit changes documentation only).

Captured with headless Playwright on Maxis against each revision's Vite source.
The HTTP fixture uses the same empty, dedicated board, project, light theme,
1774 × 950 desktop and 390 × 844 phone viewport, with device scale factor 2.
Before uses the existing four native default columns. After uses the three
repository columns verified by the database integration suite. The fixture
isolates the visible column change; it does not establish production sync.

| Before | After |
| --- | --- |
| Desktop, all columns: ![Before desktop](before-desktop-open.png) | Desktop, all columns: ![After desktop](after-desktop-open.png) |
| Phone, first column: ![Before phone first](before-phone-open.png) | Phone, Open: ![After phone Open](after-phone-open.png) |
| Phone, progress column: ![Before phone progress](before-phone-progress.png) | Phone, In Progress: ![After phone progress](after-phone-progress.png) |
| Phone, final column: ![Before phone final](before-phone-closed.png) | Phone, Closed: ![After phone Closed](after-phone-closed.png) |

The existing connection, token rejection/retry, source detail and Open board
journey runs through `test:e2e:board-source-settings`. Those unchanged screens
are not screenshot evidence for this change. Production acceptance additionally
requires real issue IDs and provider state/label checks, as described in the
[GitHub source guide](../../github-board-sources.md).
