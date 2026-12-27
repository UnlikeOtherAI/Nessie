# Live progress

A person asks an agent for live progress ("give me live progress on the release") and a notification on their phone
moves with the work until it ends. An iPhone shows a Live Activity on the Lock Screen and in the Dynamic Island;
Android shows an ongoing progress notification, which Android 16 promotes to a Live Update.

Home: **Settings › Notifications › Live progress** on web, iOS and Android: the switch, and what is on the phones
now, each with Stop. Doorways: asking any agent, tapping the notification (opens the conversation), swiping it
away, and Stop on the Android notification. Programs use `nessie_live_progress_list` / `nessie_live_progress_stop` (MCP,
`channels-inbox`) and the page tools `live_progress_list` / `live_progress_stop`.

## Nobody writes the updates

- An agent only says *what* to follow: `live_progress_start({ todoId })`, its own checklist, or
  `({ ticketIds })`, up to 50 tickets the person asking can read. It passes no words and sends no updates.
- That tool is loaded from the start of every turn a person is there for (`holdStartupTools`,
  `worker/src/run/execute/startup-tools.ts`). Left for the agent to search for, a request for live progress on three
  tickets ended in a list of tickets, and one for a single ticket in a dashboard.
- The worker reads that work again every 5 seconds (20 once nothing moved for 10 minutes) and sends what changed
  (`worker/src/control/live-progress/`). No model call, no schedule, and it goes on across runs and hand-offs.
- `snapshot.ts` decides how far it is. A checklist: finished steps, plus the running step's own count. One ticket: its
  epic's tickets, else its checklist, else its column. Several tickets: how many are done. Skipped steps and
  cancelled tickets are not part of the work.
- The tools need a person who asked in this run; a trigger or another agent cannot put anything on somebody's phone.

## Who may see it

- One row in `live_progress` for each piece of work, person and team. At most 5 at a time for one person.
- Every check admits each phone again as a push recipient (`admitPushRecipient`) and reads the work as that person may
  read it now. Lost access, a deleted agent, the switch, a sign-out or another person on the phone takes it away.
- Message previews off: the phone gets the state and the counts, never a title or a step (`withoutWords`). What is
  already there loses its words at the next check, also when the work has not moved (`sentWords`).
- Asked for by name, so quiet hours and focus do not hold it back. The live progress switch and the one for all push do.

## How it ends

| What happened | What the phone does |
| --- | --- |
| The work is done, failed or was cancelled | Shows the result for 1 hour, then goes |
| Stop, swiped away, switched off, access lost, nothing changed for 24 hours, or running for 7 days | Goes at once |

An end that no push service accepts is retried for an hour. Ended rows are deleted after 7 days.

## iPhone

- `mobile/modules/nessie-live-progress`: the app half, and `widget-ios/`, the WidgetKit extension that draws it from
  NessieUI. `mobile/plugins/with-live-progress.js` adds the extension (`<bundle id>.live-progress`), which needs its own
  App ID and provisioning profile. `widget-ios/sources.js` is the one list of its Swift files.
- Push only, so it also starts while the app is closed. The app registers the push-to-start token with the device
  (`liveActivityStartToken`, iOS 17.2 and later). iOS then issues a token for each activity, which the phone reports to
  `POST /api/v1/messaging/live-progress/devices/report` with the key that came in the push: the app has no session at
  that time.
- iOS ends any activity after 8 hours. Shortly before, the worker takes it away and starts a new one, also for work
  that has not moved.
- APNs has a budget for urgent updates: a new step, state or ticket count goes out with priority 10, a count moving
  inside a step with 5.

## Android

- A high-priority, data-only FCM message reaches `NessieMessagingService`, which extends Expo's service and
  passes on everything else. The app does not have to be running.
- Android 16 (API 36): `Notification.ProgressStyle`, promoted (`POST_PROMOTED_NOTIFICATIONS`): a chip in the status bar
  and a place at the top of the shade and the lock screen. The person can turn that off for each app.
  Before Android 16: the same notification with an ordinary progress bar.
- Its own quiet channel, "Live progress": it never sounds or vibrates.
- Messages can arrive out of order: each carries a revision, and `LiveProgressMemory.kt` refuses an older one or one the
  person has dismissed.
- `expo-notifications` clears every notification of the app when the badge becomes 0. Clear through
  `clearOtherNotifications` (`mobile/src/lib/push-notifications.ts`), which leaves live progress in place.

## Changing it

- `LiveProgressContentSchema` (`packages/schemas/src/live-progress.ts`) is the ActivityKit content state and the FCM
  payload alike. Installed apps keep reading it: add optional fields, never rename or retype one.
- Browsers and Nessie Desktop have no such notification. They show the list in Settings.

## Checking it

- `admin/e2e/live-progress/run.mjs` (`pnpm --filter @nessie/admin test:e2e:live-progress`, scripted model, its own
  Postgres database): asked for in a chat, listed in Settings, followed, stopped and switched off.
- `admin/e2e/live-progress/judgement.mjs`: whether a real model starts it when asked and only then
  ([evaluation guide](../testing/agent-capability-evaluation-guide.md#live-progress)).
- `mobile/test/live-progress-native`: an app for the iPhone simulator that starts and updates the activity from buttons.
  A simulator receives no push-to-start, so only a phone with a signed build proves that part.
- `mobile/test/android-pages/live-progress`: the same for an Android emulator, driven by a broadcast.
