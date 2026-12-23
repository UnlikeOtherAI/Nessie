# Android Compose screens in the hybrid app

A regular Nessie Android build advertises `androidPages: 2`. The app and the hosted admin share
`isComposePage` and `isComposeSheet` in `packages/screen-bar`. Android owns the view, reads,
user actions and request cancellation. On a returning launch it can restore the selected session
and open a native route without a document. Once Admin mounts it owns navigation and renewal.
No preview flag is needed. Test phones, large phones in landscape and tablets. The v1 matcher remains
for older installations. Family addresses outside `packages/screen-bar/src/family.ts`,
unsupported addresses, a different API origin and explicit web presentation keep their
existing presenter. The Nessie Family app is not hybrid: it has no web view and draws every
family address in Compose ([the family walk](focused-gates/family-native.md#android)).

## Launch

On a returning launch, compare the first frame with the last published theme and tab order.
Restart after signing out and after changing teams. Neither case should reuse the previous
team's launch appearance. The display snapshot cannot authorize a section or an API request.

1. Start with no app state. Check that sign-in opens normally. Visit Channels and close the app.
2. Cold start the same installation. The Compose shortcuts should be usable before WebView
   startup. The launch marker records the API origin and time of a Channels visit.
   The separate, private menu cache contains display labels, icons, unread counts and
   route references scoped to the last account and team. Both expire after seven days.
   A cached entry never authorizes a request. Switch teams and check that an old selection
   cannot open in the new team.
3. Tap a shortcut during startup. After the splash fades, Kotlin uses the existing HttpOnly
   refresh cookie for the active account slot. It commits rotation before starting any document.
   Check the user, organisation and team against the new response. Never open a cached address
   on a different team. A room selection waits for live directory membership. A push takes
   priority. A session without a cookie goes through Admin. Sign-out clears the marker and slot.
   The four-second menu fallback pauses during cookie rotation. Delay both the
   menu and the refresh and check that the document never overlaps rotation.
   On a returning launch, use the Channels menu to start a channel, message,
   project and ticket. Also try Add contacts from Clients. Check that no Admin
   document starts, and that dismissing a sheet restores the same list and filter.
   Open Account from the Channels overflow, switch availability to Away and
   activate In the studio. Reopen Account to check both settings, then switch
   availability to Auto and clear the status. The document count must stay fixed.
4. Delay Admin by 35 seconds. The live route must clear Retry when it arrives. Fail the load
   and retry manually. Check rotation, dark mode and large text without a stale overlay.
5. When recording launch performance, distinguish the first frame, an actionable menu, and
   authenticated content. Compare like-for-like cold starts on the same device and build type.
   The fixture below does not measure the hybrid host.

## Live text and display size changes

In the installed Android app, open the second Mail page on a tablet and choose
a thread in the reader. Change the system font size while the app is running.
The text should resize in place, with the same thread, page and Previous action.
Repeat with an unsent Clients note open. Keep the same editor and text, with no
extra launch, credential refresh or Admin document attributable to the change.
Open a Dev session log. Change Display size separately from Font size. Check
that the session, role and waiting reason stay visible and the layout resizes
without restarting the activity or loading Admin. Restore both settings and
check that the same controls remain reachable.

## Page checks

- In a connected mailbox, select a word in the middle of a rich draft and format it.
  Reopen the draft and check the selection, surrounding words and links. On a wide
  tablet, open two threads in succession with the list still visible. Remove mailbox
  access and verify the reader closes. Try Back after rotating to a narrow display.
- Open a PDF twice, page through it, then preview a DOCX and a plain text attachment.
  Check Word heading and run formatting, tables and embedded PNG or JPEG pictures.
  In a spreadsheet, compare separated columns, cached values and sheet order. Open a
  chart-only slide and compare the shared chart against its visible category table.
  The Launch checklist email has 12, 8 and 17 proofs for March through May.
  The workbook has a blank column between Blue and 42 on the November sheet.
  Verify that no external images load and formulas are never run. Complex Office
  layout, themes, embedded objects and unsupported pictures can differ from the original.
  Check the byte count and separate Save and Share actions. In an approval, verify
  that each ticket screenshot opens without cropping and that changing a formatted
  mail draft invalidates its render acknowledgement. The draft must render before Send.

- Channels → Alerts. Force the first list request to fail, retry, filter unread alerts,
  open a reminder, accept an invitation and mark all read. Check that a restricted alert
  never includes a message body. Scroll to a second page, then refresh.
- Channels → Inbox → Threads or Unread messages. Filter by project, direct or shared,
  open a reply, mark one item read and then mark the group read. Back returns through
  the same route history. Open in web keeps the exact address.
- Clients → Tasks. Change assignee, status and page size. Go forward and back a page.
  Open a record and add a next step. Check date and time, reminder, rescheduling, history,
  cancellation confirmation and completion. A failed write keeps the editable form.
- Switch team during a read. No retired owner may display a late response, navigate or
  reuse a cursor in the new team. A renewed grant retries reads without replaying writes.
  A failed grant or a missing first-frame acknowledgement leaves the hosted page available.
  On renewal during a write, the same owner can still receive the write result.

## Isolated device fixture

The Gradle project in `mobile/test/android-pages` uses the production Compose sources and the
same string generator and design system. A synthetic team inside the debug app
`works.nessie.pagesprobe` answers the page requests, and the app reaches the network only for
[the family walk](focused-gates/family-native.md#android), whose `FamilyProbe` activity is the
whole family app against an example server. The first Alerts request fails once.
The fixture does not test Expo, WebView, real authentication or server writes. Keep the fixture
separate from installed Nessie builds. Run the Android fixture through Builderella with
Gradle 8.14.3, JDK 17 and Android SDK 36.

Use `--ez guest true` in the device fixture to check the project list, channel
picker and composer. The editor of a work thread and a visitor should also open
the same room through the real app. Verify the case where both rooms are readable
against a migrated API. A simulated 404 cannot establish server behaviour.

To test a DM participant without Admin, open `/channels/room/threads/proof`
with `--es direct participant`. Triggers should show Press check and First proof,
without Run, Pause or email setup. Reopen with `?tab=triggers` and either
`--es direct disabled` or `--es direct other`. Both should stay on Messages.

To walk a new project's interview, open `/projects/press`. Overview shows Needs your
action and Plan this project. Press Grill me, answer the first card with several
options and an own answer, then answer the second card, which has one question, with
one tap. Back on Overview the card says Continue; Not needed removes it.

For recovery checks, launch the device fixture with the following Android intent extras.

- Open `/comms/conversations/client` with `--es fault revoked` and tap Refresh. The
  second request returns 403. Check that no message or composer remains. With
  `--es fault temporary`, the second request returns 503 and Retry recovers.
- Open the same conversation with `--es fault conflict` and use Assign to me. A different
  teammate claims it first. Check the conflict message and that the stale action disappears.
- On `/comms/translation-settings` with `--es fault settings`, change the team translation
  level. The first write fails. Retry should submit the same change and show the saved level.
- Open `/channels/room/threads/proof`. From Tools, mention Morgan’s assistant. The room list
  supplies this presence. Send the message and check that the fixture accepts both identities.
  Repeat with `--es fault reconnect`. Both streams disconnect immediately. The first
  message must still load while the two streams reconnect.
- Open `/channels` once, then return through `/launch` with `--es fault mail`.
  Choose Print desk. Only the first accounts read fails. Retry must open the
  selected mailbox. Cancel must leave the person in Channels.
- On `/channels/room/threads/proof`, use `--es approval activity`. Check the
  localized failure message and open Thought process from the message menu.
  The fixture also checks ambiguous mentions and principal identity on startup.
- Open `/channels/inbox/mail/mailbox/box/compose` and edit a draft. Stop
  the process before Send. Check that recipients, subject and body return.
- Open `/calendar`. Inspect the guest reply on Proof review, then create an
  event in Press. Change the destination to Personal and check the saved
  request has no team attendees, team-wide invitation or away flag.
- In Czech (`--es language cs`), open Vaše pracovní doba. Open the start time and
  check that Hodina and Minuta identify separate controls. In Časové pásmo, search
  for Prague and select Europe/Prague. Check that the sheet dismissal is localized.

Use the isolated room at `/channels/room/threads/proof` to check credential
handling. Type `password=` and the word `fixture` three times without spaces.
Restart while editing to check that the value was never saved. Type it again
and send. Discard should leave no message. Repeat and choose Save securely.
The fixture accepts only the synthetic value in the personal vault request
and rejects a message containing it. Check the masked result in the transcript.

On `/comms/conversations/client` with `--es fault activityInbox`, wait without tapping.
The event after five seconds adds Casey's reply. The next periodic read returns 403.
Check that both the messages and the actions disappear.

## End-to-end checks

With `ANDROID_RESUME_FIXTURE=1`, sign in once and record `documents` at `/__tablet-state`.
Force-stop and reopen twice. Each launch should increment `rotation`, with no further
document request during Channels → room → Back. Open Clients → All, Mail, Calendar
and Dev → Work on phone and tablet. These should also leave the count unchanged.
Set `ANDROID_RESUME_FIXTURE=no-dev` to remove Dev from the refreshed policy.
Confirm a cached tab cannot load Dev.
Opening a hosted section should add
one document. During a delayed load check that the tab title and loading indicator
stay visible. Choose a second tab and check that it wins when the document starts.
The Android cookie store may initialize WebViewFactory after first paint.
The server's document count distinguishes that initialization from loading Admin.

Enable `ANDROID_WORK_FIXTURE=1` and `ANDROID_WAITING_FIXTURE=1` on the same server
for these checks. Use the synthetic account, never a customer account.

- In print-studio, open the waiting card above the composer, close it and jump
  to its original message. Answer once and confirm the prompt disappears.
- In Alex work → Launch checklist, open the PDF, change to the second page and
  close it. Reopen the message and inspect the PNG, Word and plain text files.
  The Word document includes “Table value 42”. None should launch a file chooser.
  Verify Save separately.
- Open Studio computer in Dev → Machines. In Availability, search for New York,
  select it, save, leave and reopen. Check that America/New_York is selected.
- Open Studio chat under Clients → Accounts. Share the installation code and
  inspect the Android chooser, then cancel. Repeat on Studio news → Add to your site with
  the published signup link. Do not send the test content to another person.
- In print-studio type a few words, then choose + → Emoji. Browse by category,
  choose a skin tone and search for “hand”. Check that choosing a hand appends
  its variant to the draft without posting it. Reopen the draft. Choose the same
  variant as a reaction to an existing message. Check that the chip toggles,
  a glyph search resolves the same variant and a read-only row cannot react.
- Select only Sofia under People and focus your personal calendar. Alex's lane
  should include Check ink samples exactly once, even though that event only
  appears in the calendar collection. Open it to edit, go Back, then Show all.
  Sofia should still be selected. Focus Studio reviews with only Alex selected.
  Check that Sofia is visible, her private event still says Busy and the
  read-only Studio holidays calendar has no Add event action.
- Edit the fixture Gmail draft at
  `/channels/inbox/mail/gmail/10000000-0000-4000-8000-000000000001/compose?draftId=7d000000-1111-4000-8000-000000000066`.
  Leave, set `mail-draft-gone` or `mail-draft-offline` and reopen. Keep the
  local text hidden. Set `mail-restore`, tap Retry and check your text returns.
  Repeat with a reply to Launch checklist and `mail-source-gone`. Send the
  synthetic draft. A 502 simulates losing the acknowledgement of a held send.
  Check that the receipt is read automatically and Undo appears without another
  send. Leave and reopen the draft, choose Undo and check that the edited text
  returns and `mailDraft.submissions` stays at one.
- In hosted Channels, place and end a targeted agent call. Without reloading
  the workspace, use the Personal Assistant header call action. Deny
  microphone permission once, grant it and call again. Verify native mute,
  captions, background audio and notification hangup. Change team during a
  call and check that the old call ends without showing captions to the new team.
- In Dev → Work, select Done, open Approve the colour proof and press Back.
  The completed item should still be visible. In Open, choose Review the paper stock.
  Open Check paper samples. The role and the approval request should both be visible in the log.
- Set `ANDROID_REFRESH_DELAY_MS=5500` and tap a native destination while the
  cached directory is visible. Check the first frame of the destination, including
  on the first read of the full language catalogue. A visible loading state or
  the destination should replace the menu. Repeat a tap while the
  refresh is pending. Check for refresh, rotated and native content with no
  intervening document. Repeat at 12000 to exercise the ten-second timeout.
- With `ANDROID_RESUME_FIXTURE=expire-sheet`, reopen the signed-in app. Wait for Channels
  to load its projects, then POST to `/__android-expire` with `x-android-fixture: expire-sheet`.
  Choose New channel. Type a name during renewal. Until projects load, Create should stay busy
  without an error or Retry. The name and parent must survive the 401. Dismiss the sheet.
  Check the document count stayed constant through both refreshes.
- In Calendar, find Sofia Rossi by name. Compare the overlapping meetings and
  the busy-only interval. Open an event and go Back without leaving Calendar.
  Select a free interval, invite Sofia and check the invitation count.
- In Clients → Contact forms, open Studio enquiries. Check the form fields before
  opening Messages. The first read receipt fails. Check that only marking the
  message read is reported as failed. Retry in place, then check the unread
  count. In Outbox, open an email. Check that it fills the phone without the tab bar, that a
  long message grows the page instead of scrolling inside a box, and that the signature sits
  directly below it. Tap To and check that Cc appears, then leaves when it stays empty. Tap the
  message, use the formatting bar and the paperclip above the keyboard, and go Back without
  saving; the edit must be there on return. Edit through a failed refresh and check that a
  repeated word can be formatted independently of its other occurrences.
Compare `launchEvents` and `transcriptEvents` for the first authenticated directory read and
room response. Record when the screen becomes usable. With `denied` (refused cookie) and
`changed` (team mismatch), expect no directory read before the next document.

Warm a group with 105 rooms, some locked. Restart with `ANDROID_DIRECTORY_DELAY_MS=16000`.
Check locked rows are absent. Tap the last unlocked room before the directory arrives. Expect
no new document past 12 seconds and one open after `directory-resumed`. With 35000 ms expect
native Retry at the directory deadline and successful retry without a hosted document.
Repeat with over 512 KiB of shortcuts. Check the last project and the following Direct messages section.

For a session without native refresh, set `ANDROID_DOCUMENT_DELAY_MS=16000` and tap the cached
room before the first API read. The loading row must stay visible through the delay.
The live directory should open that room once. Repeat offline and verify that the
connection recovery page replaces the menu and allows a retry without a stale tap.

Enable `ANDROID_WAITING_FIXTURE=1` with the Channels fixture. Open print-studio and
check that Go to message lands on the question. Open Answer here, dismiss it and
answer again. Ready for print should dismiss the form and remove Waiting on you.

To check read receipts, set `ANDROID_TRANSCRIPT_DELAY_MS=6500` on the same
fixture. Open the room and cover it with More before the messages arrive.
Inspect `transcriptEvents` at `/__tablet-state`. The native request should be
answered while covered. The first receipt should appear only after closing
More. Repeat by moving the app to the background and then resuming it.

Use [the hybrid test build](../standards/android-compose-pages.md#android-verification)
for the handoff. Compare the same team and data in SwiftUI. Follow the normal entry point
and the deep link. Check Back and reopen each item after a change.

- Open a room from Channels, reply in a thread, attach an image, edit, react and search.
  A named thread must pass the ticket check with the current channel ID before loading
  messages or posting a read marker. Try a mismatched room, a missing conversation
  record and a read-only ticket. Test replies and attachment controls in each state.
- In an agent conversation, verify Ongoing, Chats, ticket and trigger actions, moving
  future updates, research, a tool approval and an interrupted voice call.
- In Alex work, open Launch checklist and tap Email the studio. Verify the recipient,
  subject and body. Go back, open the link again and check that your edits survived
  without including the recipient or message body in a navigation URL. Open Budget
  and expand and collapse the quoted history.
- From Mail, forward a message with a file. Restart during the undo window, undo the
  send and verify all fields. Review sharing warnings for documents and signature media.
  In Calendar, switch days and weeks, schedule a meeting and edit time off.
- In Clients, reply with a saved response and interrupt confirmation. Reopen and check
  delivery. Follow the same customer into Contacts, records and Tasks. Check account
  consent, language settings, a newsletter draft, form publication and Outbox review.
- In People, open Casey Morgan through the connected CRM. Check the newsletter
  consent source requirement, change consent, then undo the bounce separately.
- With `DEV_NATIVE_FIXTURE=1`, go to More, Dev, Work and Review the print proof.
  Send a steering message. The fixture accepts it but drops its first response.
  Retry and check that `/__dev-fixture` shows two submissions and one delivery.
  Repeat after resetting the fixture and restarting the app before retry.
- From More, open Dev, a ticket, a session log and machine availability. Check access
  again after switching teams. On tablets repeat with the column visible and collapsed.
- Verify accessibility labels, large text, light and dark appearance and a translated
  build. Keep the isolated test results separate from those for the full app.

## Personal mailbox and foreground checks

Use the Android work fixture. Open Alex work → Launch checklist. Expand Details to check Cc
and Reply-To. Open More and try a channel excerpt, project ticket, Finance attachment and
team agent question. Cancel each confirmation before accepting it. A channel link without an
excerpt should work without confirmation. At 900 dp with the sidebar at 40%, archive the
thread and check that Budget remains visible in the inbox. Reset the fixture to restore the row.

With a Mail thread open, put Nessie in the background. Use `disable-mail` without
sending a change event. On return check the directory and thread requests, then
verify the message is gone and Open settings is available. Use `enable-mail` and
return again. Open the thread and repeat on a phone and from a direct link.

Open Calendar, tap Sofia Rossi and check that her week opens. Return from background and
check the request log for a fresh calendar read. Repeat with a draft and an expired token.
Confirm that the draft survives renewal, then revoke access and check that it disappears.
Start editing an event, open a notification,
and check that the event survives until dismissal. Reopen an edited Outbox item in the same
team, then switch teams and ensure the previous draft is absent.

## Recovery and permissions on the loopback service

Use the same phone or tablet and the Android work fixture. Change one scenario at
a time with a POST to `/__clients-fixture`. Set `x-clients-fixture` to the value in
the first column. Use `reset` to restore the synthetic accounts between journeys.

| Scenario | Check in the app |
| --- | --- |
| `lose-outbox-receipt` | Edit the Studio proofreader message and wait for it to save. The server commits and returns 503. The same PATCH must go out once more with the same key. Check the fetched text against the local draft. No notice and no conflict may appear. Repeat with `advance-outbox` before the pause that saves to see a real conflict. |
| `race-outbox-patch` | Open the item after arming this case. Change the message and press Send. A second editor changes it between PATCH and its response. Keep the local words available to reapply and verify `dispatchAttempts` remains zero. |
| `lose-meeting-receipt` | Schedule a meeting. The service records it but returns 502. Check the calendar from the retained editor. The meeting must appear once. |
| `fail-rsvp` | Open Launch checklist. Check the time, room and organiser. Accept once to see a failure, then retry to see the conflict with Paper samples. Reopen to check the accepted response. |
| `room-member` | In print-studio, add and remove your assistant. Alex’s assistant must remain present. Check that the agent placement actions are absent. |
| `room-team` and `room-org` | Reopen channel info. Only the second role can change agent placement. Both roles can change mandatory announcements. |
| `research-budget` and `research-identity` | Open Research with DeepWater and submit a topic. Check the explanation for each refused start, the planner’s formatted answer and editable settings. |
| `research-readonly` and `research-finished` | Open a new fixture brief. Read Paper quality, Proofing costs and report detail without editing them. |

Open Budget, inspect the failed recipient and diagnostic, then choose Edit & Resend.
Check the recipient, subject and draft without sending. Use the 900 dp tablet with
the sidebar at 40% and large text to check that the timestamp leaves room for
the subject. In Mail, Calendar and Outbox, repeat a notification tap during an
edit on both startup paths. The destination should open after the editor closes.

In All Mail, expand Search filters and enter a multiword subject. Check the
request contains the entire subject, then return from a thread and clear the
filters. Repeat from a single account with a folder and unread filter selected.
Check that a draft note and a customer reply both survive switching between
them and a notification tap. In an announcement channel, mention a nonmember
and check the team warning. Interrupt a direct copy after the channel post
succeeds, stop retrying and verify that composing again does not repost it.

## Interrupted delivery and live Mail updates

- With `page-mail`, choose Select, check a thread, tap Next and check Budget.
  Expect two selected. Flag both, return to the first page and check both flags.
  Change the folder and confirm the selection clears. Set the Clients action
  to `disable-mail` and refresh. Check that the disabled mailbox's rows cannot
  be included in a later action. Open Settings should lead to that connection.
  Use `enable-mail` to restore the fixture.
- On page two choose Select and Select all. Both visited pages should count.
  Set `partial-mail` before flagging. Only Budget should remain selected.
  Tap Retry · Flag and check that only Budget received a second request.
  Repeat with Budget already flagged and the first thread unflagged. The retry
  must still flag Budget. Check the same case for Mark read with Budget read.
  For Move, verify that retry uses the original destination in each mailbox.
  If the reader is open on Budget during a partial archive, it must stay open.
- From the account list check Connect your own and AI apps. Open the More
  actions menu of a readable mailbox and verify both account settings and
  AI apps. Check the same programs destination from a live email endpoint.
- In Calendar, choose two people, focus a Nessie calendar and use Show all.
  Check the focused name above Show all even in an empty week. Both people
  should still be selected after clearing the focus. Leaving a connected account instead
  clears its implicit personal week and people filter.
- In a restored Dev menu, find ST-2 above ST-1 on both phone and tablet.
  Open each ticket directly and check its title, status and Back destination.
  Open Builderella, Failing CI, DeepTest and Model preferences in turn.
  Each should open a native screen in the selected team. Check the
  [dashboard fixtures](dev-native.md#dashboard-checks) for fleet sign-in,
  job results, ticket progress and agreement text.
- Use `ANDROID_RESUME_FIXTURE=expire-sheet` and `ANDROID_TRANSCRIPT_DELAY_MS=5000`.
  Write part of an internal note in Casey Morgan's conversation and tap a
  notification for Calendar. POST to `/__android-expire` with `x-android-fixture`
  set to `expire-inbox` and refresh the reader. Between `reader-revalidating`
  and `reader-resumed` the old transcript should disappear and Calendar should
  stay queued. The note should return with its text intact. Clear it and check
  that Calendar opens only once.
- In an attached presentation, check a filled arrow, a rounded rectangle,
  a custom polygon and a diamond with an inset gradient. The shape fill
  should follow the outline without clipping the text. Repeat with a grouped
  arrow and diamond using a non-zero child origin and with a custom arc.
- Set the Clients fixture action to `page-mail`. Open Alex's mailbox, tap Next and open
  Budget. Start at phone width and check both the toolbar and system Back. Each must
  return to Budget and Previous. Repeat on a tablet. Reconnect or change its flag.
  The list should still show Budget and Previous.
  With `ANDROID_RESUME_FIXTURE=expire-sheet`, POST to `/__android-expire` with the header
  `x-android-fixture` set to `expire-mail`. Refresh Mail and wait for renewal after the
  accounts read returns 401. Resize the Mail surface below
  540 dp while reading, then go Back. Budget and Previous must remain visible.
  Swipe in either direction, check the available actions with TalkBack, then archive
  Budget from the tablet list. The reader should close and Previous should still work.
- Set `lose-note-receipt` and add an internal note. Reopen the conversation and retry
  the unchanged draft. Check one note and one revision advance. Editing the text starts
  a separate request. Switch between note and reply while a notification is waiting.
  The notification must stay queued until the replacement draft has loaded and is empty.
- Set `lose-direct-receipt`, mention `@Taylor` in print-studio and choose **Post and send
  a direct message**. Reopen the draft and check the partial-success notice. Retry should
  revalidate the original post and finish the unconfirmed copies with their existing IDs.
  A missing or mismatched `directTextRecipientId` must be rejected, including on retry.
  Check `direct` in `/__clients-fixture` for one post, one copy and two requests. Stopping
  instead should leave the original channel post in place.
- Open a presentation with two inherited gradient stops at 10%. Check the sharp transition
  at one tenth of the slide. Check a radial master with an off-centre focus and a
  rectangle with a separate linear fill. In the Outbox, paste a subject surrounded by U+FEFF, edit
  the body and wait for it to save. An unchanged server-normalized result must not trigger a conflict.

## Agent conversations, attachments and uncertain email

With the Channels and Work fixtures enabled, POST to `/__clients-fixture`
with `x-clients-fixture: android-recovery`. The response includes `recovery`.

- Open `/channels/<dm>` from the returned data. Choose a suggested question.
  Check the first message and return to the list. Search for part of the question,
  clear the search, swipe the unread row to mark it read and change the preference
  for reopening the latest conversation. Check the saved question and preference.
  Open Channels and tap Studio helper. Verify that the thread opens directly.
  On a tablet choose the same agent in the sidebar to see the list again.
  Turn the preference off and verify that the next directory tap shows the list.
- Open `/comms/conversations/<conversation>`. Retry the failed attachment in
  the message menu. Check that the refreshed message no longer offers Retry.
- Compose in Operations inbox using a synthetic address ending in `.invalid`.
  The service returns an uncertain result. Reopen the composer, refresh the
  status with the single Refresh button and check that submissions stays at one. Simulate checking Sent
  and choose the acknowledgement action. The new message should be blank.
- Set `mail-draft-html` or `mail-draft-attachment` and reopen the test Gmail draft.
  Check that the editor, Save and Send are absent. The attachment case should
  name Colour proof.pdf. Verify the Gmail drafts link. Use `mail-draft-uncertain`
  to simulate a provider update without confirmation. Check that the update
  warning and New email replace the retry loop, including with a frozen send.
  Verify New email opens an empty form. Reset with `mail-restore`.
- Use `mail-patch-uncertain` before changing an existing Gmail draft. On Save
  or autosave, the editor must give way to the update warning without another
  write. Set `mail-draft-discarded` and refresh. Expect a missing draft notice
  and New email. Repeat with a fresh link to the discarded Gmail draft and no
  local receipt. The fixture returns `502 PROVIDER_FAILED` after provider deletion.
  Repeat with `mail-draft-gone` to cover a missing content row. A plain 404 with no matching action must still hide all edits.
  Restore the fixture with `mail-restore`.
- Open the Operations mailbox at `/channels/inbox/mail/mailbox/<account>/compose?folder=INBOX&agentCard=<proposal>`
  with the proposal ID returned by the fixture. Check recipient, subject and
  body before editing. Clear Cc and Bcc on a card that supplied them. Both
  must stay empty when Edit opens Mail, even when the response omits the keys.
  Repeat with a saved card whose Edit link uses the old
  `/mail/mailbox/` prefix. Changing the account, repeating the folder or using
  a path different from the card’s own Edit link must hide the proposal.
  Choose Proof desk for the team and check the address and Studio extension 3.
  Turn the signature off for one email and check the saved team choice persists.
- Open a writable conversation or Mail composer. With local dictation missing,
  tap the microphone and compare the setup and team choices. Cancel and verify
  no segment reached the fixture. Choose the team, grant microphone access,
  check the timer starts without a second tap, record for at least one second
  and stop. The synthetic transcript should appear
  once, unsent. Deny access and use Open Settings to reach Nessie’s permissions.
  While recording, switch audio inputs or block the microphone from system
  settings with Nessie in the foreground. Repeat by backgrounding the app.
  Check the timer stops and the interruption leaves the draft intact. A ready,
  enabled local recognizer must never increment the fixture’s segment count.
- In Dev open the waiting session log. Compare the success and failure
  colors and outcome labels. Choose Earlier. Preparing paper should
  appear and Earlier should disappear on the terminal page. Expand and collapse Output using TalkBack.
  Check the focus and disclosure action in both states and compare the columns.
- On a test account with calling enabled, start a native Assistant call before
  Admin loads. Open a hosted destination and switch teams. Check that audio
  and the ongoing notification end when the original session retires.

### Returning to work on Android

- Visit nine ordinary rooms and a DM. Reopen Channels and choose **Recent channels**.
  Verify the newest eight rooms in order, no DM or repeats, and no room locked in
  the current directory. Switch teams. Check that no previous team’s entries appear.
- In Account, check same-name users’ emails and photos before and after a hosted visit.
- Choose Oldest in Inbox and expand a mailbox in Channels. Reopen All and relaunch. Verify both choices per team.
- From People and Inbox → Customer details, assign an address. Check the Person, Business
  and Location search labels. Search Locations for Quay. Load ten more and choose Quay studio 11.
  Create a missing location. Drop the assignment response, check the failure message,
  background the reader and return. After the access checks, retry with the original request ID
  and revision. Verify one location and the correct assignment.
- Background Customer details and revoke transcript access. Return without a new
  session. Verify the contact is hidden. Repeat for a record’s Finance tab with
  only Finance access revoked, well before the old lease would have expired.
- Open plain mail and expand its quoted history. Verify both web links and a phone
  number. The phone number must open the dialler without placing a call. Verify a
  mail link pre-fills a draft only in a writable mailbox. In HTML mail and a campaign
  preview, check headings, long text, links, artwork, 140% text and TalkBack order.
  Both bodies scroll with the page. Verify no remote image request before consent.
- Put two eligible invoices in one message and a third in an earlier message.
  Open Send to Finance beside the second invoice. Check the file name, message ID,
  attachment index and personal-mailbox confirmation. Refresh before confirming.
  Removing the selected file must close the sheet without substituting another.
- On pending page and to-do template approvals, open the subject before deciding.
  After approval or rejection, verify the subject link still works without decision
  controls. Invalid subject IDs must not create a navigation action. Fail the reply
  endpoint read and check that Retry and Open in web are both available.
- Start a campaign and signup form from People. Verify the list, clear it, then try a list you lost.
  In Newsletter settings test sender addresses, alert and list agents, and pictures on page two.
- With no sender available, open mailbox setup from a draft and from a signup form.
  Check signup blocks and flags, delivery, activity, bounces and opt-outs. Open a contact and go Back to Recipients.
  Check scheduled audience and test delivery, inherited agents, draft preview and links both ways between resends and originals.
- Edit email → Text. Format a second repeated word. Add and remove a link. Test quotes, lists, centring and literal HTML paste.
  Reopen at 140% with TalkBack. Check toolbar labels and a 48 px portrait in Desktop (pan 640 dp) and Phone (reset to 360 dp).
  Choose an unset pictures folder from the editor. Check edits save first. Tap Done during autosave, type again and verify on reopen.
  Press toolbar or device Back during autosave. Save joins the write. On failure, verify Save, Discard and Cancel.
  From a direct editor link, verify a successful retry and Discard both open the campaign.
  Schedule elsewhere with Preview off. Renew the session. Check the latest read-only email.
  Force a 409. Cancel reload, fail it, then confirm it and save against the new revision.
- Create a test webhook. Check both copy actions on a disposable device without recording the address.
  Verify hint, creator and last message. Cancel, then rotate. Verify the old address fails. Never capture it.
- In Account and Channels check generated SVGs, uploads, project art and agent portraits. Other users’ assistants hide portraits. Check the Project settings target.
