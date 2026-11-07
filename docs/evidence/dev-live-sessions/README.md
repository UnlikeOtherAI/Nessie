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

## Follow-ups: the bell, the push switch and answer refusals

The same fixture drawn by the base revision `a0c6e5f83e` and by
`feat/live-sessions-admin-followups`, at 1280 and 390 px
(`bell=1`, `page=notifications`, `requests=command&refuse=<code>`).

Before, the bell read every coding session row as "Someone mentioned you" and
opened nothing; Settings › Notifications had no switch for coding sessions;
and every refusal of an answer read "The request could not be confirmed" with
a Retry that would be refused again — or, when the request had already ended,
vanished without a word. The reconnect re-read changes no picture: it is
pinned by `admin/test/dev-live-sessions.test.ts` and the suite's socket drop.

### Bell rows for coding sessions, open — 1280 px

| Before | After |
| --- | --- |
| ![Before](bell-sessions-before-1280.png) | ![After](bell-sessions-after-1280.png) |

### Bell rows for coding sessions, open — 390 px

| Before | After |
| --- | --- |
| ![Before](bell-sessions-before-390.png) | ![After](bell-sessions-after-390.png) |

### Settings › Notifications, push switches — 1280 px

| Before | After |
| --- | --- |
| ![Before](settings-coding-sessions-before-1280.png) | ![After](settings-coding-sessions-after-1280.png) |

### Settings › Notifications, push switches — 390 px

| Before | After |
| --- | --- |
| ![Before](settings-coding-sessions-before-390.png) | ![After](settings-coding-sessions-after-390.png) |

### Answer refused: the request had already ended — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-refused-not-pending-before-1280.png) | ![After](request-refused-not-pending-after-1280.png) |

### Answer refused: the request had already ended — 390 px

| Before | After |
| --- | --- |
| ![Before](request-refused-not-pending-before-390.png) | ![After](request-refused-not-pending-after-390.png) |

### Answer refused: only the session’s own program can answer — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-refused-not-answerable-before-1280.png) | ![After](request-refused-not-answerable-after-1280.png) |

### Answer refused: only the session’s own program can answer — 390 px

| Before | After |
| --- | --- |
| ![Before](request-refused-not-answerable-before-390.png) | ![After](request-refused-not-answerable-after-390.png) |

### Answer refused: another answer is already on its way — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-refused-already-answered-before-1280.png) | ![After](request-refused-already-answered-after-1280.png) |

### Answer refused: another answer is already on its way — 390 px

| Before | After |
| --- | --- |
| ![Before](request-refused-already-answered-before-390.png) | ![After](request-refused-already-answered-after-390.png) |

### Answer refused: the answer does not fit the request — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-refused-invalid-before-1280.png) | ![After](request-refused-invalid-after-1280.png) |

### Answer refused: the answer does not fit the request — 390 px

| Before | After |
| --- | --- |
| ![Before](request-refused-invalid-before-390.png) | ![After](request-refused-invalid-after-390.png) |

### Answer refused: the computer is not answering — 1280 px

| Before | After |
| --- | --- |
| ![Before](request-refused-offline-before-1280.png) | ![After](request-refused-offline-after-1280.png) |

### Answer refused: the computer is not answering — 390 px

| Before | After |
| --- | --- |
| ![Before](request-refused-offline-before-390.png) | ![After](request-refused-offline-after-390.png) |
