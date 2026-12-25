# What native code asks for, and who answers

Native views used to send these requests to the web page. With `NATIVE_CORE` on, `mobile/src/core` answers all of them.
This is the complete list: a view that needs something else asks for an address, or adds a row here in the same change.

## How a request travels

A view emits `{ owner, id, value }`. `CoreShell.receive` keeps `status-ink`, `creation-available` and the stack's `state`
for the frame and gives the rest to `AppCore.receive`, which routes by owner:

| Owner | Answered in |
| --- | --- |
| `stack` | `AppCore.stackRequest`. `columnRevision` numbers a request; the next `stack` message answers it. |
| `menu/<slot>` | `MenuController.press` (`menu-controller.ts`), after Back, account and team picker |
| a screen's grant owner | `ScreenActions` (`actions.ts`) |

`ScreenActions` acts only for the screen a person can touch. `renew` and `defer-push` also count from a covered one. An
owner whose screen has closed is ignored.

An address in a section the team keeps from this person does not open: the core says so and they stay where they are
(`Sections.denies`). Two pages of Admin follow their own rule, as on the web (`SectionFeatureGate.tsx`): one trigger
opened from a conversation, for anybody but an administrator, and `/admin/people`, for somebody the server says manages
the team's people. That question is asked only when they open the page.

## Requests from screens

| Id | Value | What the core does | Still to do |
| --- | --- | --- | --- |
| `navigate` | address | opens it (`NavigationController.open`) | |
| `follow` | web address | a link somebody wrote: opens a page of the app in its team, or the browser (`LinkRouter.follow`); never a sign-in or a consent. The iOS stack asks it too | |
| `back` | | closes a sheet, a step inside an Admin screen (Android) or the screen | |
| `close` | | closes the sheet or the screen, never a step inside it | |
| `confirm` | | closes the sheet; a deleted contact list also leaves its own page | |
| `present-message` | `channel/thread/root/message` | opens the conversation at that message | |
| `create` | `message`, `channel`, `channel:<project>`, `project`, `ticket`, `agent` | opens the address that creates it | the menu offers a project to anybody but a guest, a ticket to somebody with a project, an agent to somebody with Admin (`creationOffers`) |
| `account` | | opens `/account-menu` | |
| `accounts` | | sends the other accounts of this device to the sheet | |
| `switch-account` | user id | opens that account (`SessionStore.switchAccount`) | |
| `switch-team` | team id | switches to a team of this account | no view sends it: the team picker calls the core |
| `logout` | | removes this phone from the account's notifications (`services/push.ts`), signs the account out, forgets what the person left here ([what and how](../../standards/native-delta-cache.md#what-else-a-person-leaves-on-the-phone)), and opens the next account, if any | |
| `team-picker` | | opens `ShellSlots.TeamPicker` (`sign-in/screens/TeamPickerScreen.tsx`) | |
| `focus` | | turns focus mode on or off (`services/settings.ts`) | shows at once; a failed save returns the old choice and says so |
| `language` | one of `NATIVE_LOCALES` | speaks that language at once and saves it (`services/language.ts`) | an UnlikeOtherAI account saves it with a session renewal, any other with its preferences |
| `text-size` | `small`, `medium`, `large` | saves the text size of the person (`services/settings.ts`) | reaches the pages as `textSize` in the palette |
| `admin` | `<revision>:<command>[:payload]` | `AdminHostHandle.perform` | |
| `refresh` | | reads the open shared Admin screen again (`AdminHostHandle.refresh`), every query its controllers use, as the web's pull to refresh refetches a page; the screen is published once more when the reads have answered | only a screen the shared controllers draw sends it (`NativeAdminPage.swift`, `NativeAdminPage.kt`), and waits for that newer screen |
| `renew` | | restores the session, which also reads `me` again | |
| `defer-push` | `true`, `false` | holds a tapped notification while the person writes | |
| `open-or-missing` | address or empty | see below | |
| `connector-consent` | request | answered by `AndroidPages.tsx`, never by the core | |
| `status-ink`, `creation-available` | | the frame: status bar ink, and where the create button stands | |
| `ready` | | the frame drops the last run's list; the core does nothing | |
| `open-browser` | | shows Kelpie on this device (`services/kelpie.ts`), and says so when it cannot | |
| `check-access` | | asks UOA again whether the organisation may use Nessie (`services/access.ts`) | only the held-access screen sends it |
| `dismiss-billing` | | puts the billing reminder in Alerts away until its news change (`services/access.ts`) | the palette's `billingReminder` says what to draw |
| `browser-thread` | thread id or empty | names the conversation an assistant may open the browser beside | |
| `message-sent` | `<thread>/<message>` | remembers where a message was written, so the page an agent opens for it opens here (`services/page-follow.ts`) | |
| `picture-replaced` | | fetches the person's own picture again wherever it is drawn (`userPhotoRevision` in the palette) | the hosted settings say the same through `AdminHostServices.pictureChanged` |

`resize-sidebar` stays in `AndroidScreenLayers.tsx`. `select` and `order` come from More (`MoreSheet.swift`,
`ShellDock.kt`) and go to `AppCore.selectTab` and `AppCore.reorder`.

An address may carry something that works once: a pairing code, a sign-in request, a call, a fragment. It never enters the
history, a grant, storage or a log (`publicAddress`). An Admin screen gets the whole address as `intent`, only while its
visit is shown for the first time. A program's sign-in request that names a team (`approvalOrg`, `approvalTeam`) switches
to that team before it opens.

## Requests from the iOS stack

| Id | Value | What the core does |
| --- | --- | --- |
| `open` | address | opens it, or holds it until somebody is signed in |
| `popped` | visit key | UIKit already went back to this screen; the history follows |
| `back` | | goes back |
| `section` | tab key | the iPad's sections column |
| `create` | as above | the iPad's create menu |
| `bar` | `team`, `account` | the list bar's two buttons |
| `state` | JSON | the frame: what is on top, for the tab bar |

## `open-or-missing`

A request that names another address opens that address natively. An empty one, or one that names the screen's own
address, means the screen could not draw itself: its visit is marked missing and says "Can't open this here" in place,
and the fault is reported. Android sends it for an address without a screen (`PageLayout.kt`) and when a page's texts
cannot be read (`AndroidPagesModule.kt`). iOS has no sender: the core marks an address no screen draws as missing itself.

## Page functions and events nobody calls any more

With the core on, no script runs. What each one did is now done here:

| Page function or event | Now |
| --- | --- |
| `__nessieNavigate` | `NavigationController.open`, `.link`, `.select` |
| `__nessieNativeBack`, `__nessieStackCommit` | `NavigationController.back`, `.popped` |
| `__nessieScreenBarAction`, `__nessieScreenBarBack`, `__nessieScreenBarMenu` | every native screen has its own bar |
| `__nessieToggleTabMenu` | the native More sheet |
| `__nessieToggleTeamMenu`, `nessie:team-picker-command` | `AppCore.openTeamPicker` |
| `__nessieToggleAccountMenu` | `/account-menu` |
| `__nessieOpenWebAccountMenu` | nothing: every row of the native account menu opens an address of its own |
| `__nessieCreateFromPhoneMenu`, `__nessieCreateChannelForProject` | `AppCore.create` |
| `__nessieCloseTransientMenus`, `nessie:close-search-overlay` | nothing to close |
| `nessie:open-search-overlay` | `/search` |
| `nessie:menu-command` | `MenuController.press` |
| `nessie:panel-command` | the native conversation chrome |
| `nessie:native-chat-navigation` | `ScreenActions` |

## What the page kept up to date

`services/installed.tsx` lists what runs while somebody is signed in. Everything that repeats goes through
`services/pulse.ts`: at once, then every so often, one run at a time, and only while a person can see the app.

| Message or work of the page | Source in the core | How often |
| --- | --- | --- |
| `nessie:attention`: tab badges, the number on the app icon | `services/attention.ts` | 15 s, and with each screen; none in focus mode |
| `nessie:account`: presence, status emoji | `services/presence.ts`, which also tells the others | 25 s; leaving the front says so once |
| `nessie:account`: name, language, text size, focus mode | `me`, read again by `services/person.ts` | 15 s |
| `nessie:account`: the person's picture | none: a native screen finds it itself, with its bearer | |
| Push surface: the conversation that must not ring | `services/push-surface.ts` | 25 s, and with each screen |
| Time zone that follows the device | `services/person.ts` | once for each zone, on coming to the front |
| Announcement over the first screen of every section, until its revision is dismissed on this device | `services/announcements.ts`, `AnnouncementNotice.tsx` | 60 s |
| Unread news: `unreadNews` in the palette, for the account button and the News row of the account menu | `services/announcements.ts` | 30 s, and after `/news` |
| Held access: `/billing-hold` in front of every screen but `/admin/billing*` (`navigation/hold.ts`, `BillingHold.swift`, `BillingHold.kt`) | `services/access.ts` | 30 s |
| Apps the team requires: the sheet `/required-apps` (`RequiredApps.swift`, `RequiredApps.kt`) | `services/required-apps.ts` | on entering a team, on coming to the front and every 10 minutes; a closed sheet stays closed until the app starts again. Connect opens `/settings/apps/:appId` (`native-admin/ConnectApp.tsx`), the person's own connection, which needs no Admin section |
| Product counts | `services/usage.ts` (`docs/testing/product-usage.md`) | sent every 15 s |

## What a sign-in says to the identity service

`sign-in/flow.ts` sends the same as the web (`admin/src/lib/pkce.ts`):

| Field | At the authorise address | At the exchange | When |
| --- | --- | --- | --- |
| `theme` | yes | the same value, kept with the pending sign-in | always: the palette on screen, `nessie` signed out (`ThemeWatch.signInTheme`) |
| `teamHint` | yes | | an invitation, or a new proof for one team |
| `organizationId` | yes | the same value | an invitation: its organisation's own way to sign in |
| `prompt=select_account` | yes | | another account |
| `locale` | | yes | a language was picked on the sign-in screen, and the provider is UnlikeOtherAI |

## Whose phone it is: the push token after the update

The server keeps one row for each push token and moves it to another account or team only for the installation that holds
its recovery key or its last ownership proof (`api/src/services/device-token-registration.ts`). The old app kept both in
the page's own storage, which native code cannot read. iOS hands the updated app the same token, so without a way back the
phone would answer `DEVICE_OWNERSHIP_PROOF_REQUIRED` at its first account or team switch for good.

The person a row belongs to may therefore replace a lost recovery key. All of this must hold:

- the caller is that person (the same user, in any of their teams, also when the row was switched off by a sign-out);
- they came in through UnlikeOtherAI, and that session began after the row was last registered or switched off;
- the session is not revoked, and its bearer is newer than the one that registered last.

The proof changes with the key, so whatever the old app left behind opens nothing any more. Everybody signs in once after
the update, which is exactly this case.

Who could abuse it:

| Who | What they can do | Why not more |
| --- | --- | --- |
| Another account that knows the token | nothing: 403, and the row stays as it is | only the person on the row gets as far as the check |
| Someone with a stolen bearer | what a bearer could do before: refresh the row, or switch it off | a renewal and a team switch keep the session's id, and the phone registers at every start, so its session is older than its row. A local session gets a new id at each switch, so it never counts |
| Someone with a bearer of a later session of that person, say in a browser | could take the row over, if they also know the token | no answer hands the token to anything but the phone that sent it. With both they hold what is on the phone itself |
| Someone who can sign in as that person | the same | they are that person to every part of Nessie. The phone's own next sign-in takes the row back |
| The person who had the phone before | nothing | after a transfer the row is not theirs. After their own sign-out it is, until the next person registers |

**What stays shut.** When the first person to sign in after the update is not the one on the row, the server refuses them:
it cannot tell this phone from someone who copied its token. The app then gives the token up, so the other person's
notifications stop appearing there, and asks again when an account opens. It works once the person on the row has signed in
there. On Android the token itself changes and the question does not arise. Closing this needs a proof that arrives by push
(the server sends a code to the token and the app returns it).

## Messages the page sent that have no native source yet

| Message | Used for | Owner |
| --- | --- | --- |
| `nessie:project-shortcuts` | pictures of project tabs | none; the tabs show the folder icon |
| `sections` in a chat grant | the conversation's own section list | the conversation views (S4) |
| `nessie:voice-call-*` | placing a voice call from the page | S8 |
| Dev menu's T3 session rows | open work in the Dev list | S9 |
