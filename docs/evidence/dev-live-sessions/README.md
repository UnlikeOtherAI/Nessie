# Dev live sessions: before and after

The same fixture data (`admin/e2e/dev/fixture.tsx`) drawn by the base revision
`1b7a5ea942` and by `feat/live-sessions-admin`, at 1280 and 390 px. Before, the
column and the session page ignored what a session asks its owner, so the
request was invisible. Toasts and answer delivery are new states with no prior
equivalent.

## Dev column with sessions waiting on approvals, a question and another client — 1280 px

| Before | After |
| --- | --- |
| ![Before](list-pending-before-1280.png) | ![After](list-pending-after-1280.png) |

## Dev column with sessions waiting on approvals, a question and another client — 390 px

| Before | After |
| --- | --- |
| ![Before](list-pending-before-390.png) | ![After](list-pending-after-390.png) |

## Session asks to run a command — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-command-before-1280.png) | ![After](request-command-after-1280.png) |

## Session asks to run a command — 390 px

| Before | After |
| --- | --- |
| ![Before](request-command-before-390.png) | ![After](request-command-after-390.png) |

## Session asks to change files — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-files-before-1280.png) | ![After](request-files-after-1280.png) |

## Session asks to change files — 390 px

| Before | After |
| --- | --- |
| ![Before](request-files-before-390.png) | ![After](request-files-after-390.png) |

## Session asks to use a tool — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-permission-before-1280.png) | ![After](request-permission-after-1280.png) |

## Session asks to use a tool — 390 px

| Before | After |
| --- | --- |
| ![Before](request-permission-before-390.png) | ![After](request-permission-after-390.png) |

## Session asks three questions — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-question-before-1280.png) | ![After](request-question-after-1280.png) |

## Session asks three questions — 390 px

| Before | After |
| --- | --- |
| ![Before](request-question-before-390.png) | ![After](request-question-after-390.png) |

## Session asks for a secret — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-secret-before-1280.png) | ![After](request-secret-after-1280.png) |

## Session asks for a secret — 390 px

| Before | After |
| --- | --- |
| ![Before](request-secret-before-390.png) | ![After](request-secret-after-390.png) |

## Request only the session’s own client can answer — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-elsewhere-before-1280.png) | ![After](request-elsewhere-after-1280.png) |

## Request only the session’s own client can answer — 390 px

| Before | After |
| --- | --- |
| ![Before](request-elsewhere-before-390.png) | ![After](request-elsewhere-after-390.png) |

## Earlier requests, unfolded, above a waiting one — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-settled-before-1280.png) | ![After](request-settled-after-1280.png) |

## Earlier requests, unfolded, above a waiting one — 390 px

| Before | After |
| --- | --- |
| ![Before](request-settled-before-390.png) | ![After](request-settled-after-390.png) |

## Shared viewer reading two waiting requests — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-readonly-before-1280.png) | ![After](request-readonly-after-1280.png) |

## Shared viewer reading two waiting requests — 390 px

| Before | After |
| --- | --- |
| ![Before](request-readonly-before-390.png) | ![After](request-readonly-after-390.png) |

## Answer refused by the computer — 1280 px

| Before | After |
| --- | --- |
| New state; no earlier equivalent. | ![After](request-delivery-failed-after-1280.png) |

## Answer refused by the computer — 390 px

| Before | After |
| --- | --- |
| New state; no earlier equivalent. | ![After](request-delivery-failed-after-390.png) |

## Toasts when the reader’s own sessions need them or end a turn — 1280 px

| Before | After |
| --- | --- |
| New state; no earlier equivalent. | ![After](live-toast-after-1280.png) |
