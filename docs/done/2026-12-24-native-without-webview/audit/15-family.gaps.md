# 15-family gaps (Nessie Family on iOS and Android)

Context: the Family build is the same `mobile/` code with `NESSIE_APP_VARIANT=family`. Its whole app address is `https://family.nessie.works/app` (`mobile/variants/family.js`), and universal links only open `/app` and `/app/family*` (`mobile/variants/hosted-links.js`). Native screens exist for four sections only: chats list, lists, one list, calendar (`packages/screen-bar/src/family.ts` NATIVE_FAMILY_SECTIONS). Every other family screen is the hosted page. Deleting the WebView removes all of them.

### Family chat conversation (talk to a helper), new chat, manage chat
- Web: admin/src/family/chat/FamilyConversation.tsx, FamilyNewChatPage.tsx, FamilyChatManage.tsx, useFamilyChatActions.ts; reached from the Chats tab and every Home helper card.
- iOS: every chat row and the `+` button open the page address `/family/chat/<id>` or `/family/chat/new` (FamilyRoute.swift: `conversation()` is "the page's own screen"; hands back through `action("present-web")`).
- Android: FamilyRoute.kt `FamilyPage` falls back to `session.emit("present-web")` for these addresses.
- Kind: hands-back (list is native, destination is not).
- API: `/api/v1/messaging/channels`, `/api/v1/messaging/channels/:id/messages` (+stream), `/api/v1/agents/recruits`, `/api/v1/personal-assistant/*`.
- Size: L (live composer, streaming, voice, attachments, cards, rename/mute/leave, helper picker and starters). The work Channels native conversation (ConversationPage.swift / ConversationPage.kt) can be reused: ChatSendReconciliation.swift:129 and ConversationPage.kt:146 already switch to a plain composer for `teamInterface == "family"`, but nothing routes family there.

### Home (first tab: Ask Nessie, helpers, today, setup doorway)
- Web: admin/src/family/home/*, route `/family`.
- iOS/Android: no native Home; first tab is the page. `FamilySection` has no home case.
- Kind: missing.
- API: `/api/v1/personal-assistant`, `/api/v1/comms/calendar/team-week`, `/api/v1/tasks`, `/api/v1/messaging/channels`, user-scope settings `person.firstRun`.
- Size: M. Includes the dictation mic (VoiceDictationControl) which native add-item and ask fields lack.

### Tab bar, More sheet, titles, badges, iPad rail
- Web: admin/src/family/shell/useFamilyNavigation.ts, FamilyNativeMore.tsx, FamilyMoreSheet.tsx, FamilyRail.tsx.
- iOS: tab list is whatever the page publishes in `nessie:navigation-tabs` (cached for cold start in ChannelsHomeCache.swift:356; iPad rail from `sections` stack message PhoneStack.swift:406). More opens the page sheet through `window.__nessieToggleTabMenu`.
- Android: home/ShellDock.kt:31,41 draw published tabs; More is the page's.
- Kind: page-fed.
- API: none beyond the viewer's presentation (grown-up/child/young; FamilyShared.swift:133, FamilyShared.kt:156).
- Size: S–M. Native must own FAMILY_NAVIGATION per presentation, unread counts from `/api/v1/messaging/unread`-style endpoints already used by the chat list, and a native More.

### Native session grant (token, team, user) comes from the page
- iOS: ChatAPI.swift:41-76 builds from the grant in `nessie:chat-preview`; on 401 it waits for the page to supply a new token (ChatAPI.swift `waitForReplacement`, 5 s; `action("renew")` NessieChatModule.swift:174,296). No refresh of its own.
- Android: NessieChatModule.kt `admit` 194-224; launch-mode restore from the WebView cookie jar (AndroidSessionStart.kt:4, `restore`) is limited to `teamInterface == "work"`, so Family gets none.
- Kind: page-fed. Every "independent" family screen below is only independent once a grant exists.
- API: UOA sign-in and `/api/v1/auth/*` refresh, team list.
- Size: L (native sign-in, native refresh, team choice, cold start). Shared with every other area, see 15-native-seams.md.

### Calendar settings: connect or reconnect Google/Microsoft calendar, sharing choice
- Web: admin/src/family/calendar/CalendarSettings.tsx, me/ConnectionsCard.tsx, setup/EmailStep.tsx.
- iOS/Android: settings row calls `present-web` (iOS Family calendar page; Android family/calendar) and lands in the page.
- Kind: hands-back (consent flow is a browser redirect).
- API: `/api/v1/comms/providers`, OAuth start endpoints, calendar sharing settings.
- Size: M (system browser consent with return link; the family return address needs a native presenter).

### Young day "Ask a grown-up", photo-to-list result, helper conversation from an item
- Web: calendar/YoungDayPage.tsx, lists/usePhotoToList.ts, ListItemSheet helper chat.
- iOS: FamilyListPage.swift:205 navigates to a page conversation after the photo is uploaded. Android: FamilyListPage.kt:52.
- Kind: hands-back, resolved by the conversation gap above.
- Size: S once native conversation exists.

### Me: language, picture, colour, connections, switch family, sign out, Help
- Web: admin/src/family/me/*, help/*.
- iOS/Android: no native Me. The work account menu has sign-out and switch-account (ChatAccountMenu.swift:204, AccountPage.kt:114) but the family build never reaches it.
- Kind: missing.
- API: `/api/v1/identity/users/me`, avatar upload, team switch, UOA logout.
- Size: M.

### Notes (shelves, live document editor, presence)
- Web: admin/src/family/notes/*.
- Native: none for family. Kind: missing. API: `/api/v1/documents*`, live doc stream. Size: L (live editor).

### Safe (logins with step-up reveal, documents, keepers)
- Web: admin/src/family/safe/*.
- Native: none. Kind: missing. API: `/api/v1/secrets*`, step-up (password/authenticator), attachments. Size: M–L (secure reveal, copy, auto-hide).

### Parents, People, Child, Plan, invitations
- Web: admin/src/family/parents/*.
- Native: none. Safeguarding alerts route to the child's chat (admin/src/navigation/family-addresses.ts) in the page only. Kind: missing.
- API: `/api/v1/identity/people`, invitations, supervision, UOA billing overview and seats.
- Size: L.

### First-run setup
- Web: admin/src/family/setup/*, progress in user-scope `person.firstRun`.
- Native: none. A brand-new family cannot finish setup without the page. Kind: missing. API: invitations, hire helpers, mailbox connect. Size: L.

### Helper and family portraits, shell look
- Web: shell/HelperPortrait.tsx, assets.ts (public/family/helpers, family mark). Native screens use NessieUI icons only. Kind: missing. Size: S (bundle assets in both native design systems).

### Cold start, universal links, push tap, sign-in
- `family.js` adminUrl and hosted-links.js `/app/family*` route into the WebView; push taps call `__nessieNavigate` (mobile/src App.tsx:433); sign-in is a web login in the WebView. Kind: page-fed. Size: L.

### Checked and complete (INDEPENDENT once admitted)
- Calendar week, entry rows, facts, freshness, whose-week, young day, read-aloud (iOS AVSpeechSynthesizer, Android TextToSpeech), add and edit event: native API calls via admitted ChatAPI/PageSession.
- Lists overview, one list, item sheet, add item, tick/untick, move, assign, attachments, archive done, new, rename, remove list.
- Chat list data: kinds, names, last line, unread, personal assistant row.
