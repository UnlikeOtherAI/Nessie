# Unread and alerts: the gaps the audit left

The audit of 16 November 2026 fixed three things: Mark read for replies with a
disclosure basis (#1763), unread counts hidden by the menu, and two alerts
that never arrived. It also found the gaps below and left them. This plan
closes them. It is the contract for the agents working in parallel: **this
document wins over a brief; the code wins over this document — report the
deviation, do not paper over it.**

Rule zero applies to every item: a count or an alert is finished only when a
person can see it from where they stand and get to what it is about.

## Decisions

Made in the person's favour, so nobody has to ask. Each is one line to reverse.

1. **An approval request rings.** It pushes under the existing "assigned work"
   notification switch. The text is generic and names no content.
2. **A reply rings the thread, not the room.** A reply inside a reply thread
   pushes to that thread's followers and to anyone it mentions. Top-level
   messages and direct messages are unchanged.
3. **An agent's unprompted answer reaches the person it is for.** A run nobody
   is waiting on live (a reminder, a schedule, a trigger, ticket work, a
   delegation) pushes its answer to the person the run acts for, when they may
   read the room, and to the one person of a one-on-one room. It does not push
   to every member of a shared room.
4. **A whole room can be marked read.** One action on the room's row and in
   its header marks everything in it that the person may read. Threads gets
   "Mark all read".
5. **Every section says what is waiting on its button.** Clients and Dev join
   Channels, Projects and Docs on the rail, the phone tab bar and the native
   tabs. Mail shows a count only where an existing read already carries it;
   no new call to a mail provider is added for a badge.
6. **A muted room is quiet on the desktop too**, and a desktop nobody has
   touched for five minutes stops holding back the phone's notifications.
7. **Every alert arrives live and says what it is.** Every kind publishes
   `alert.created`. An Agent Store alert names what happened and opens it.
8. **The phone's icon counts the rooms the menu counts.** Deleted, dashboard
   and Clients rooms leave the native badge. Organisations whose sign-in is
   UOA's still get no icon total: that is the existing rule in
   `docs/standards/user-alerts.md`, and it stays.

Not in this run, with the reason:

- A silent badge refresh on the phone after reading elsewhere needs a native
  app release.
- Pending approvals have no list by design (`docs/approval-gating-spec.md`,
  "Core rules"); the unused `usePendingApprovalCount` hook is not given a
  surface.
- Failed workflow runs already ring the bell and push; they get no rail badge.

## Tranches

One owner each. **Edit only the paths listed for your tranche.** If the work
needs a file another tranche owns, stop and report it; do not edit it.

| # | Branch | Owns | Paths |
| --- | --- | --- | --- |
| T1 | `t3/unread-fu-alert-rows` | Alert rows: what each says, where it opens, the Alerts page live | `admin/src/components/shared/AlertRow.tsx`, `admin/src/facades/alerts/hooks.ts`, `admin/src/facades/alerts/keys.ts`, `admin/src/pages/AlertsPage.tsx`, `admin/src/layouts/admin-shell/AlertsBell.tsx`, `api/src/services/alerts.ts`, `api/src/contracts/alerts.ts`, `packages/schemas/src/alert-records.ts`, admin `inbox.json` in every locale, their tests |
| T2 | `t3/unread-fu-alert-delivery` | Server delivery of alerts: `alert.created` for every kind, push for approvals and due tasks | every alert writer in `api/src`, `worker/src`, `packages/*/src` except T1's files; `worker/src/control/attention-dispatch.ts`, `worker/src/control/push-notification-copy.ts`, `worker/src/control/push-preferences.ts`, `packages/schemas/src/realtime-ws*.ts`, `packages/schemas/src/delivery-jobs.ts`, their tests |
| T3 | `t3/unread-fu-push-recipients` | Who a message push reaches, and the native badge | `worker/src/control/push-dispatch.ts`, `worker/src/control/push-badge.ts`, `worker/src/run/execute/reply-push.ts` and its callers in `worker/src/run/execute/`, `worker/src/control/push-recipient-*.ts`, `api/src/services/channels.ts` only to move the channel-list predicate into a shared package, that new shared module, their tests |
| T4 | `t3/unread-fu-section-counts` | Counts for Clients, Dev and mail on the section buttons and in their menus | `admin/src/facades/alerts/section-attention.ts`, `admin/src/layouts/admin-shell/SidebarRail.tsx`, `MobileTabBar.tsx`, `admin/src/bridges/AttentionDisplayManager.tsx`, `admin/src/layouts/admin-shell/clients-menu/**`, `CommsSidebarNav.tsx`, `DevSidebar*.tsx`, the Dev menu builder, `admin/src/facades/comms/**`, any small count route it must add under `api/src/routes/comms/`, a new suite `admin/e2e/section-counts/`, their tests |
| T5 | `t3/unread-fu-mark-room-read` | Mark a room read, Mark all read in Threads, the conversations doorway on a phone and in an empty main chat | `api/src/routes/threads.ts`, `api/src/routes/channel-*.ts`, `api/src/services/message-read-state.ts`, `packages/team-admin/src/message-unread.ts`, `admin/src/layouts/admin-shell/channels-menu/**`, `admin/src/pages/ThreadsPage.tsx`, `admin/src/pages/channels/**`, `admin/src/facades/threads/**`, `admin/src/facades/channels/**`, `admin/src/components/features/channels/**` except `AnnouncementConfirmationControl.tsx`, admin `channels.json` and `shell.json` in every locale, `admin/e2e/unread-badges/**`, their tests |
| T6 | `t3/unread-fu-desktop-notifications` | In-app and desktop notifications, presence, live count refresh | `admin/src/facades/notifications/**`, `admin/src/bridges/PushSurfacePresenceHeartbeat.tsx`, `admin/src/bridges/MessageNotificationBridge.tsx`, `admin/src/facades/agents/realtime.ts`, their tests |
| T7 | `t3/unread-fu-browser-suites` | The browser suites that no longer run on main | `admin/e2e/sidebar-menus/**`, `admin/e2e/read-cache/**` |
| T8 | `t3/unread-fu-banner-preferences` | The open app's banner and desktop notification follow the person's notification settings | a new browser-safe module in `packages/schemas/src/` for the preference rule and its tests, `worker/src/control/push-preferences.ts` and the worker files that import it (import lines only), `packages/schemas/src/realtime-ws-payloads.ts` and `realtime-ws-event-map.ts` (the `message.new` / `message.reply` payload only), `packages/runtime/src/message-envelope.ts`, the callers that announce a message whose mentions they already resolved (`api/src`, `worker/src/run/**`), `admin/src/facades/notifications/**`, their tests |

Each tranche has its own worktree on Maxis, database and ports:

| # | `-Wt` | `-Db` | `-DbPort` | `-AdminPort` |
| --- | --- | --- | --- | --- |
| T1 | `fu1` | `nessie_t1` | 55811 | 58112 |
| T2 | `fu2` | `nessie_t2` | 55812 | 58122 |
| T3 | `fu3` | `nessie_t3` | 55813 | 58132 |
| T4 | `fu4` | `nessie_t4` | 55814 | 58142 |
| T5 | `fu5` | `nessie_t5` | 55815 | 58152 |
| T6 | `fu6` | `nessie_t6` | 55816 | 58162 |
| T7 | `fu7` | `nessie_t7` | 55817 | 58172 |
| T8 | `fu8` | `nessie_t8` | 55818 | 58182 |

Shared files nobody edits: `admin/package.json` except to add one script line
(T4), `turbo.json`, `AGENTS.md`, the website (`web/`), and
`admin/release-notes/`. The orchestrator writes the release note and the
nessie.works docs once, after integration. Each tranche reports the lines it
wants in them.

Engineering docs: each tranche updates the standard its change belongs to, in
its own new paragraph or heading, so the integration merges cleanly:
`docs/standards/user-alerts.md` (T1, T2), `docs/web-push.md` (T2, T3, T6),
`docs/standards/reply-threads.md` (T5), `docs/navigation/native-shell.md`
(T4), `docs/standards/testing.md` or the suite's own header comment (T7).

## What each tranche must find first

Every premise below came from reading code during the audit and some of it
was not re-checked. **Confirm each premise in the code before changing
anything.** Where the code already does what is asked, say so and skip it.

### T1 — alert rows

- `agent_store` alerts (`packages/team-admin/src/agent-store/alerts.ts`,
  metadata `{ reason }`, relation `agentListingVersionId`) have no branch in
  `describeAlert` (`AlertRow.tsx`) or `getAlertLink` (`hooks.ts`), so they
  read "Someone mentioned you" and open nothing. Give each reason its own
  line and a destination: the review page
  (`/admin/advanced/agent-store-review/:versionId`) for `submitted`, the
  listing (`/admin/agent-store/:slug`) for a decision or removal. Project the
  ids the admin needs from `api/src/services/alerts.ts`; add nothing private
  to the row text.
- `approval_requested` has no link when the row has no channel; `team_invitation`
  has none at all. Give each a destination or say why none is right.
- `useAlertEvents` is mounted only by `AlertsBell`. The Alerts page must stay
  live where the bell is not on screen.
- A row that is clicked is marked read. A row that has been on screen in a
  visible page for the Alerts page should be marked read by sight, as Threads
  cards now are (`admin/src/hooks/useSeenInForeground.ts`). The bell's
  dropdown stays click-to-read.

### T2 — alert delivery

- Only `mention` publishes `alert.created`. Write one publisher and call it
  from every writer after its row is durable: `task_assigned`, `task_due`,
  `knowledge_published`, `knowledge_shared`, `task_set_health`,
  `trigger_health`, `trigger_machine_access`, `call_missed`,
  `approval_requested`, `automatic_membership_health`, `board_ticket_changed`,
  `board_source_health`, `workflow_run_failed`, `budget_alert`,
  `clients_attention`, `deep_crm_*`, `billing_*`, `agent_store`,
  `sms_application_decision`, `executor_folder_sync`, `executor_session`,
  `team_invitation`. A new realtime kind must be inert for older clients
  (`scopes: []` where the event map needs it). The frame carries ids only.
- Approvals: `createApprovalUserAlerts` (`packages/runtime/src/user-alerts.ts`)
  and `raiseApprovalAlert` (`worker/src/run/execute/approval-suspend.ts`)
  write a row and queue no push. Queue one through the attention dispatch
  (`worker/src/control/attention-dispatch.ts`), preference class
  `assignedWork`, generic copy in every push language, opening the
  conversation the card is in. `task_due` gets the same treatment.
- `local_inference_health` has a visibility arm and no writer was found.
  Find the writer or report that the kind is dead.

### T3 — push recipients and badge

- `handlePushDispatch` rings every channel member for a reply. Apply
  decision 2: followers of the reply's root (`MessageThreadFollow`) and its
  mentions.
- `enqueueInteractiveReplyPush` returns early unless the run is interactive.
  Apply decision 3. The person a run acts for is in its actor context;
  one-on-one rooms are `isSinglePersonRoom` in
  `packages/runtime/src/one-on-one-room.ts`.
- `loadPushBadgeCount` filters only `archived_at`. Apply decision 8 with the
  same room predicate the channel list uses (`buildChannelListWhere`,
  `api/src/services/channels.ts`); share the predicate, do not copy it.
- Do not change `worker/src/run/mention-alerts.ts`: the mention push it queues
  is already in this branch.

### T4 — section counts

- `sectionAttentionCounts` counts `channels`, `knowledge`, `projects`. Add
  `comms` (customer conversations waiting on this person's team, the number
  `useCommsAccountAttention` already totals) and `dev` (coding sessions
  waiting on this person, `lib/dev-work.ts`). The rail, the tab bar and the
  native `nessie:attention` message read the same function; the native shell
  already defaults a section it does not know to 0.
- A count that is asked for everywhere must be cheap: one bounded read, a poll
  no faster than 30 s, and the realtime events the shell already receives.
  Do not mount a section's whole sidebar data to get a number.
- The Dev menu's own task badges are built from an empty list
  (`DevSidebarContent.tsx`). The Contact forms row in the Clients menu has no
  count though each form reports `counts.unread`. Mailbox rows show only a
  problem icon.
- A person without the Clients or Dev section sees no badge and causes no
  request for it.

### T5 — mark a room read

- New `POST /api/channels/:channelId/read`: every thread of the room the
  caller may open (`listReadableChannelThreadIds`), its roots and its reply
  threads, through `markThreadRead` with the request's own authority
  (`sourceActor`), so nothing the caller may not read is acknowledged. Bounded
  work per call; publish `thread.read` for the reader's other sessions.
- "Mark as read" on a channel, a direct message, an agent and a project row
  of the Channels menu (the row's "⋯" menu, `SidebarMenuRow.menu`) and in the
  room's header menu. "Mark all read" as a header action on Threads.
- On a phone the Chats tool lives in the conversation header and shows no
  count; the rail's count (`unreadConversationTotal`) must reach it.
- A room whose main chat has nothing unread while its conversations do says
  so in the main chat, with one press to the list.

### T6 — desktop notifications

- `useMessageNotifications` raises a banner for a muted room. It must not.
- `PushSurfacePresenceHeartbeat` reports a surface for as long as the window
  is focused. Apply decision 6: no pointer or key input for five minutes
  means no surface.
- `message.deleted` and `message.updated` do not refresh the channel list, so
  a deleted unread message leaves its count behind.

### T7 — browser suites

- `test:e2e:sidebar-menus`: `projects-docs-tree` lands on the error screen and
  `admin-people` never settles, on main as well. Make every state pass or
  remove a state that describes a screen that no longer exists, saying which.
- `admin/e2e/read-cache/run.mjs` imports the `router` export that
  `router.tsx` lost; `admin/e2e/unread-badges/run.mjs` shows the repair
  (`navigateInApp`).
- A suite that fails leaves its Vite server on its port. Make the suites stop
  their server on failure.

### T8 — the open app follows the notification settings

Added on 16 November after T6 reported it. T6 made a muted room quiet in the
open app; the rest of the settings still do nothing there.

- **Settings › Notifications** says its switches and quiet hours govern the
  banner in a desktop or browser session as well as the push
  (`notifications.deliveryDescription` in admin `settings.json`). The open app
  (`admin/src/facades/notifications/useMessageNotifications.ts`) reads only
  `pushEnabled`, Focus and mute: **Channel messages** off, **Mentions** off
  and **Quiet hours** change nothing there.
- The server's rule is `shouldSuppressPushForPreferences` in
  `worker/src/control/push-preferences.ts`: pure, built on
  `UserPreferencesSchema` and `Intl`. The admin cannot import the worker.
- The open app cannot tell a mention from an ordinary message: `message.new`
  and `message.reply` carry no mention information
  (`MessageNewEventSchema`, `buildMessageEnvelope` in
  `packages/runtime/src/message-envelope.ts`).

Decisions, already made:

1. **One rule, shared.** Move `isWithinPushQuietHours` and
   `shouldSuppressPushForPreferences` into `@nessie/schemas` (browser-safe,
   beside `UserPreferencesSchema`) with their tests. The worker imports them
   from there; no second copy and no re-export left behind for old import
   paths. `shouldShowPushMessagePreview` moves with them if that is simpler.
2. **The frame says who is mentioned.** `message.new` and `message.reply` gain
   an optional `mentionUserIds`: the people this message alerts as mentioned,
   the same list the writer hands to the mention alerts and to the push
   (`mentionUserIds` on `push.dispatch`), card respondents included. Omitted
   when empty. It is carried on restricted messages too: the `mention`
   `alert.created` frame already names the same person on the same channel
   scope, so this discloses nothing new; say so in the comment. The list is
   resolved once by the writer and passed down, never parsed out of content in
   the admin.
3. **The open app applies the rule per message.** The kind is `mentions` when
   the frame's `mentionUserIds` holds the signed-in person, else `messages`;
   the banner and the desktop notification are suppressed exactly when
   `shouldSuppressPushForPreferences(preferences, now, kind)` says so. Counts,
   cache refreshes and thread invalidation still run; only the interruption
   stops, as with a muted room. Mute and the on-screen conversation keep their
   existing checks.
4. **An older build stays unharmed.** The field is optional: an older
   publisher omits it and the message is treated as an ordinary one; an older
   admin ignores it. Add no new event name and no new scope.

Not in scope: alert banners other than messages, the native shells, and any
change to what the server pushes.

**Verification is deferred.** Maxis is unavailable (16 November, evening) and
nothing heavy may run on the Mac, Minis or umac. Do not open a connection to
any of those machines. Implement, review your own diff against the callers,
commit and push. Put the gate's steps file in your report, ready to run as
`-Wt fu8 -Db nessie_t8 -DbPort 55818 -AdminPort 58182`, and list every check
under "Not verified".

## Working rules

- Your checkout is your own worktree. Create your branch from the commit you
  start on, commit only your paths, push after every commit, never open a
  pull request, never merge, never touch another worktree.
- Commit messages say what changed and end with these two lines:
  `[skip ci]` and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  Every branch push starts the full CI on GitHub; the marker stops it, and
  the gate on Maxis is this run's verification. CI runs once, on the
  integrated head.
- Follow `AGENTS.md`. Open the standard a routed rule points to before
  touching its area. No string-matching on what a message means. Files stay
  under 500 lines. Every string a person sees is translated in all seven
  admin locales; `pnpm lint:translations` must pass.
- **Heavy work runs on Maxis, never on this Mac and never on Minis.** No
  install, build, typecheck, lint or test here. Use the gate runner:

  ```bash
  scp -q steps.ps1 'ondre@Maxis.local:C:/Users/ondre/AppData/Local/Temp/<wt>-steps.ps1'
  ssh ondre@Maxis.local 'powershell -NoProfile -ExecutionPolicy Bypass -File $env:TEMP\nessie-agent-gate.ps1 -Wt <wt> -Branch <branch> -Steps $env:TEMP\<wt>-steps.ps1 -Db <db> -DbPort <port> -AdminPort <port>'
  ```

  It checks out your pushed branch in `C:\Users\ondre\Projects\Nessie\.worktrees\<wt>`,
  installs, generates the Prisma client, migrates your database, runs your
  steps and prints each step's exit code with the tail of any failing log.
  A steps file is lines such as
  `Step 'typecheck' { pnpm exec turbo run typecheck --no-daemon --filter='@nessie/api' }`.
  It waits for a free slot, so a run can sit quiet for a while. Run it as a
  background command; do not poll in a tight loop.
- Tests go through Turbo with `--no-daemon` (`pnpm exec turbo run test --filter=<pkg>`),
  or the package's own focused script. Database tests need the `-Db` and
  `-DbPort` you were given. Browser suites need `-AdminPort`; they are
  route-mocked and need no database.
- Prove one new test fails without your fix: run it against the unfixed
  source (in a steps file, `git checkout origin/main -- <file>` then the test,
  then `git checkout HEAD -- <file>`), and report the failing assertion.
- UI changes: take matching Before and After pictures on desktop (1280) and
  phone (390) with a browser suite, and leave them in
  `C:\Users\ondre\AppData\Local\Temp\<wt>-shots\` on Maxis. Commit no image.

## Report

End with exactly these sections, short:

1. **Branch and head** — branch name, full commit hash, pushed.
2. **Premises** — each one: confirmed, or false with the line that shows it.
3. **Changed** — what now happens, by file and symbol.
4. **Verified** — each gate command and its result, the hash it ran on, and
   the test that fails without the fix.
5. **Not verified** — what you could not check and why.
6. **Deviations and requests** — anything that differs from this plan, and
   any file outside your paths that needs a change.
7. **For the release note and the docs** — one or two plain sentences per
   visible change, and where pictures are.
