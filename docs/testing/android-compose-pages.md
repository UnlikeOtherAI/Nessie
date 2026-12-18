# Android phone screens in the hybrid app

A regular Nessie phone build advertises `androidPages: 1`. The app and the hosted admin share
`isAndroidPage` in `packages/screen-bar`. The page still owns access, navigation, history, the selected
team and token renewal. Android owns the view, reads, user actions and request cancellation.
No preview flag is needed. Unsupported addresses, tablets, Family, an older build, an API
mismatch or an explicit web presentation stay with the existing presenter.

## Launch

1. Start with no app state. Check that sign-in opens normally. Visit Channels and close the app.
2. Cold start the same installation. The Compose shortcuts should be usable before WebView
   startup. The only Android launch marker is the API origin and time of a Channels visit.
   It expires after seven days. No team names, messages, permissions or credentials are in it.
3. Tap a shortcut during startup. The page must first report the signed-in Channels route.
   A later tab tap replaces a queued shortcut. Push links, a different first route and login
   take priority. Sign-out clears the marker. If the native menu cannot mount within
   four seconds, the shell abandons that launch surface and starts the document.
4. Exercise retry after a failed document load. Rotate the phone and check that no stale page
   occludes the web screen. Check the same steps in dark mode and with large text.
5. When recording launch performance, distinguish the first frame, an actionable menu, and
   authenticated content. Compare like-for-like cold starts on the same device and build type.
   The fixture below does not measure the hybrid host.

## Page checks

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
same string generator and design system. The debug app `works.nessie.pagesprobe` has no network
permission. A synthetic team answers the page requests. The first Alerts request fails once.
The fixture does not test Expo, WebView, real authentication or server writes. Keep the fixture
separate from installed Nessie builds. Run the Android fixture through Builderella with
Gradle 8.14.3, JDK 17 and Android SDK 36.

## Remaining iOS coverage

Keep the list below in sync with the iOS route registries. A route is only ready when a person
can use the corresponding actions from the real entry point.

| iOS surface | Android implementation |
| --- | --- |
| Channels launch | Compose shortcuts on return. The live Channels directory and cached personal menu still differ from iOS. |
| Alerts, threads, unread | Compose on supported phone routes. Focused deep links, research and other special states retain their existing presenter. |
| Clients task list, detail, creation and changes | Compose. A linked record opens with its existing presenter. |
| Conversation, channel information, files, search, creation, account and mail | Existing React Native preview and hosted pages. Kotlin conversion remains. |
| Clients dashboard, inbox, outbox, contacts, lists, records, CRM, businesses, locations, newsletters, forms, outreach, accounts, settings, calendar | Hosted pages. See the 17 sections in `ClientsRoute.swift`. |
| Dev work, session logs, machines and T3 | Existing React Native preview and hosted pages. |
| iPad split navigation, wide layout, tablet and system sheets | Existing Android shell. |
