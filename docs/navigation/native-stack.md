# The native stack

On Android phones and tablets, [Compose pages](../testing/android-compose-pages.md) use the existing
route owner and team grant without advertising a system navigation stack.
Both ends check `androidPages` and the address. Version 2 covers the shared Compose
route and sheet registries. Version 1 covers the original phone inbox and task screens.
The web presenter stays available until the native owner acknowledges a frame.
A returning Android launch can renew the selected session before loading Admin.
Keep cached Channels interactive until the live directory paints. If the person
chooses a hosted tab, show the tab name and progress while the first document
loads. Resolve the latest selection against the authorised tab order.

Chapter of [Navigation — how it is done](overview.md), beside
[the native shell contract](native-shell.md). On an iPhone build that advertises
`nativeStack: 1`, one system navigation controller draws every phone screen and
the one bar above them. A native screen and a web page are pushed, popped and
swiped the same way. The page still decides where a route leads. An iPad build
that advertises it keeps that stack for the detail and draws the sections and a
section's list in a column of its own ([iPad](#ipad)).

Regular Nessie iOS builds now enable the native stack and native Channels by
default (opt out with `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=0`), so Channels,
Clients (including Mail and Calendar), Dev ([native Dev addresses](#native-dev-addresses)),
and web pages all share one persistent system navigation controller without
tearing down or remounting the stack between tabs. Older builds that omit
`nativeStack: 1` keep the scoped Clients/Dev handoff, where the hosted admin
requests the stack as the person enters Clients and returns the WebView to the
regular shell when they leave. On an iPhone that supports the large-phone
landscape layout, Clients pins its native menu beside the detail. Rotation
keeps the route and the detail controller and moves the menu between the phone
stack and the leading column. Returning to portrait leaves an open conversation
in place, with Back available. Only Clients requests the split column. Finance
uses the phone stack at full width in either orientation. Rotation keeps the
current Finance address and its filters, including a selected settings tab.
Other landscape sections, Android and Nessie Family use the presenters
described in [the native shell contract](native-shell.md).

## What changed

Before, an iPhone drew three bars: a SwiftUI one for the Channels home, another
for conversations opened through the page, and a React Native imitation over web
pages. The WebView stayed full-size beneath them, and going from a native list
to a web page hid the native view while the page slid its own layers.

Now `PhoneStackHost` (`mobile/modules/nessie-chat/ios/PhoneStack.swift`) owns a
`UINavigationController` for the whole signed-in phone shell:

| Screen | Drawn by | Bar |
| --- | --- | --- |
| Channels home | SwiftUI (`ChannelsHomeView`) | the shared header |
| A section's list | SwiftUI (`MenuColumnView`), from the page's `MenuColumn`, or from the one kept from the last visit | the shared header, with what the page's descriptor adds for that list |
| The first screen of Finance, Projects, Docs and Search | SwiftUI (`SectionRootController`), from the app's own reads | the shared header |
| A conversation | SwiftUI (`NativeChatPage`) | UIKit items set before the push |
| A web page | the live admin document | the page's screen-bar descriptor |

The bar has one appearance for every screen, set on the bar itself. A control
never arrives in one colour and settles in another.

In [the shared header](#the-header-every-tab-shares), the leading item hosts a
UIKit button with a 44-point height. The SwiftUI team picture, name and chevron
size the button. Long names use the available leading space so Alerts, Focus and
the account stay reachable. The button forwards the existing team-picker action
to the shell. Its touch region stays inside the navigation bar, below the system
status region.

For a coordinate regression, use a signed-in iPhone development build with
`EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1`, which enables the native Channels toolbar.
The test opens Channels from the tab bar if the app starts in another section.
Generate the standalone XCTest project from the repository root.

```sh
node mobile/test/tablet-native/create-ios-project.mjs \
  .native-verification/phone-channels-toolbar \
  mobile/test/phone-channels-toolbar/PhoneChannelsToolbarTests.swift
```

Run `NativeTabletTests` on the iPhone simulator. The test opens and closes the
picker from the upper and lower portions of the leading, middle and trailing
parts of the button. In the app, also tap the picture, the first and last
letters of the visible name and the chevron. Check that the adjacent More,
Alerts, Focus and account controls open or act independently, that they stand in
the same place on the next tab, and that a swipe from the system status region
still opens the system panel.

## Every tab opens from the app

A tab the person presses shows its first screen in the same frame. The page is
told, and brings newer rows when it has them. Nothing on the way waits for the
page: not its first load, not a reload after an update, not a dialog it has
open. This is the iPhone's half; [the iPad's column](#ipad) keeps its lists the
same way.

`mobile/App.tsx` sends `{ t: 'tab', path, endpoint }` at the press.
`PhoneStackHost.openSection` (`PhoneStackSections.swift`) picks the screen:

| Tab | First screen |
| --- | --- |
| Channels | the live home, or its cached rows (`ChannelsHomeCache`) |
| Finance, Projects, Docs, Search | `SectionRootController`: the app's own screen, its reads with the session |
| Any other section with a list | `MenuScreenController`, with the rows it last had (`SectionMenuCache`) |
| A tab the page draws itself | the shared header, and the page under it when it has arrived |

- **The screens stay.** A tab's first screen is one controller for as long as
  the person and the team stay the same, so its scroll position, its header and
  its pictures survive a visit to another tab.
- **The cache has an owner.** `SectionMenuCache` writes a list only when the
  page published it settled, for the person, organisation and team whose session
  the home holds. Another person or team never sees it. It leaves with the rest
  of the cached home.
- **The app's own screens do not wait for the session.** Docs' links are
  there at once, and Projects and Docs start from the rows they last read
  (`SectionSession.kept`, in the same cache). They stand on their tab whatever
  the page would draw there, so an older or newer web package changes nothing. A
  read that fails leaves the rows that are up. Only the exact address is the
  tab's; `/search?query=…` is a screen over it.
- **The page catches up.** Until the page reports the chosen tab, its reports
  about the tab it is leaving, or one the person passed through, change nothing
  on screen (`StackSections.Intent`). After 3 seconds, or 20 while the page is
  still starting, the page's own route decides again.
- **Rows that are up are not replaced by less.** A list that is still loading
  waits 1.5 seconds before it takes the place of kept rows, and one that lacks
  some of them 0.4 seconds. A row is the same row under another publisher
  (`MenuColumn.identities`), so what did not change does not move.
- **A new session keeps the home.** When the page starts over for the same
  person and team, the Channels home on screen is brought to the new session
  (`HomeScreenController.isHome`) and not made again.
- **A press on kept rows works.** A row carries the `address` it leads to
  (`interface/screens/menu-entry.json`), and the app opens that. A press only
  the page can carry out, such as opening a group, runs when the page's own rows
  arrive, if that is within 15 seconds.

The page also keeps publishing a section's rows while one of its own dialogs is
open, because the app shows that dialog over the list. It takes no press until
the dialog closes. A screen or sheet of the app over the page still withdraws
them (`onlyWebLayersOpen` in `admin/src/navigation/full-bleed-layers.ts`).

The shell keeps what it cannot deliver yet. `pageListens` in `App.tsx` is false
from the start of a document until its first route. A tab, an address or
something new to create that is chosen meanwhile goes to the page when it can
hear it (`askPage`), and the last choice counts.

So the round "+" stands on Channels whenever the home has its rows, from the
first frame of a launch and through a reload. Its menu has the rows it last had,
and the tabs start with the counts they last had (`startupThemeSnapshot`). A page
that has just started reports none until it has read its own (`attentionDisplay`
in `admin/src/bridges/AttentionDisplayManager.tsx`). When the person goes back to
the list, "+" and the tab bar's colours come in with it: the stack reports the
screen beneath as the pop starts, or as a swipe is let go (`StackReport`).

A document the shell asks for again carries `__boot` in its address, so that the
WebView loads it anew. `forgetBootMarkerScript` (`mobile/src/lib/boot-marker.ts`)
takes it off before the page reads its address, and the stack compares the path
of a section's address, never the whole of it.

Going to another tab, More, the team switcher or the account ends editing first.
Left to UIKit, the keyboard of a field on the last tab comes back when the sheet
closes. The tab bar takes no part in the keyboard's layout
(`safeAreaRegions = .container` in `mobile/patches/react-native-bottom-tabs@1.3.0.patch`).
SwiftUI otherwise moves it below the window while there is a keyboard, and iOS 27
can end one without saying so, for example with the keyboard's microphone key.

### The header every tab shares

The team, Alerts, Focus and the account stand in the same place and look the same
on every tab of the iPhone. `TabHeader` (`TabHeader.swift`) is their one source.
It observes the Channels home's store, which keeps reading whichever tab is up,
and the shell's own colours, names and pictures. The controls of each tab draw
from that one object, so going to another tab changes nothing in them.

A page adds only what is its own (`StackBar.own`): its primary action stands
left of the shared controls, and everything else goes into More with Recent
channels. When only the contents of More change, the button stays and its menu
is replaced.

UIKit takes controls off a bar that has no room for all of them, at any text
size. The shared controls are therefore pinned (`pinnedTrailingGroup`), so what
the tab adds folds away first, and the team's name is cut at its end to the room
the others leave (`StackBarBuilder.reserved`, measured on iOS 26 and 27 on phones
from 375 to 440 points wide). It is measured again when the text size changes.

Page headers elsewhere, on Android and on the iPad keep the rule in
[the shell contract](native-shell.md), where Focus and the account are on the
Channels menu alone.

The app opens these controls itself (`PhoneStackHeader.swift`). Focus and the
account need the person's session; pressed before it is there, the press is
carried out when it arrives, if that is within 15 seconds. The account sheet
opens over whichever tab the person is on.

### Without the page

While the page cannot be reached, the tabs stay and work: their rows, headers
and the app's own reads do not need it. The connection screen appears between the
header and the tab bar only where the page is what is missing, which is a tab the
page draws itself, or after a press only the page can carry out. The app
[asks again by itself](../running-the-apps/mobile.md#connection-recovery).

### Changing the team

The team control opens the native sheet at the press
(`TeamPickerSession`, `mobile/src/lib/native-team-picker-session.ts`) with the
rows it last had. A row pressed before the page's switcher is ready is held for
as long as the page takes, and handed over once. A sheet that has no rows yet
closes after 30 seconds. The team the person is in closes the sheet and asks for
nothing. The shell tells the stack which team was chosen
(`{ t: 'team' }`, with its name and picture), so when the present team's grants
end, the next team's cached Channels takes their place in one step, without a
blank screen between them. A team that was never open on this phone has no
cached home. Its name and picture then stand over an empty list in the list's own
colour until the home has read its rows, and a loading mark appears only after
0.6 seconds (`LateLoadingMark`). If the page does not come back with that team
within 30 seconds, it says why itself.

The page's shell is away between the two teams, and the page reports the colours
of its root. They belong to no signed-in screen, so the header keeps its own
(`createDocumentPalette`). The page covers itself with "Opening your team…"
meanwhile. The app shows that
team already, so it does not show the cover (`PhoneStackHost.setOverlay`). A
dialog that is still open one second after the team arrived is shown.

## A web page is a screen

There is one admin document. It is created by the React WebView and lent to the
stack (`WebViewKeeper`, found by the wrapper's `testID`
`nessie-admin-webview`). It shows inside the web screen on top. A web screen
beneath keeps a picture of itself. While a native screen is on top the document
stays where it was, or in the window behind the stack when no web screen is
left, so it never stops running.

Three things follow:

- **The page does not slide.** `PhoneNavigationViewport` runs no transition
  and arms no edge swipe on the stack. `supportsNativeStack()`
  (`admin/src/lib/native-shell.ts`) decides.
- **The page holds its outgoing layer.** Before it shows another layer it
  posts `nessie:stack-change` and waits for `window.__nessieStackCommit(id)`.
  The stack takes the outgoing screen's picture, commits, and runs UIKit's push
  or pop. A shell that never answers is not waited for beyond
  `NATIVE_STACK_COMMIT_TIMEOUT_MS`.
- **A web screen stays covered until it is drawn.** After the swap the page
  posts `nessie:stack-painted`; until then the incoming screen shows the work
  surface's colour, or the picture it kept.

A native conversation pushed over a web page leaves that page mounted and
frozen beneath it (`frozen` on the viewport), so returning to it reloads
nothing.

## Messages

All of them cross the existing WebView bridge. The shell forwards them to the
stack one by one, in the order they came (`chatModule.stackMessage`,
`mobile/src/lib/native-stack.ts`), because a prop only carries the latest value.

| From the page | Carries | The stack |
| --- | --- | --- |
| `nessie:chat-preview { destination }` | `kind` (`menu`, `chat`, `web`), history `key`, `address`, `parent`, `depth`, `generation` | chooses the presenter and whether this is a return |
| `nessie:stack-change` | `id`, `direction`, `from`, `to` (layer keys) | pictures the outgoing page, commits, pushes or pops |
| `nessie:stack-painted` | the change `id`, or the history `key` | shows the live document in the screen that waited |
| `nessie:stack-state` | `layerKey`, `swipeBack` | names the layer on top; arms or disarms the edge swipe |
| `nessie:screen-bar` | the shared descriptor per layer | draws the bar (`StackBarBuilder`) |
| `nessie:menu-column`, `nessie:channel-panel` | a list or panel and its bounds; `ownColumn` on an iPad's section list | draws a section's list, or a control inside its web screen |
| `nessie:stack-list` (iPad) | `section`, or null when the section has no list | shows that list in the list column, or returns it to the sections |

The shell resolves a descriptor before the stack sees it: each icon becomes a
system symbol (`SCREEN_BAR_SF_SYMBOLS`, one per `ScreenBarIcon`, checked by the
type) and the existing width rules decide what fits and what folds into More.
Menus are system menus. A press calls `__nessieScreenBarAction(layerKey, id,
itemId?)`; the page keeps every handler.

The stack reports back `{ kind, depth, bar }` for the screen on top. The shell
uses it to offer the floating creation control on the Channels list only. iOS
chooses the tab bar icon and label colors.

## Back

- **A native screen** pops natively. A conversation the page's ledger admitted
  also tells the page, as before.
- **A web screen's Back control** is the system's, bound on the preceding
  controller's `navigationItem.backAction` (`syncBackActions`), running the top
  web screen's own `__nessieScreenBarBack(layerKey)`. The page may refuse (an
  unsaved form) or go somewhere the stack could not guess; the stack follows
  what the page says. When a native screen sits on top, the preceding
  controller's `backAction` is cleared so UIKit pops the native screen directly.
- **The edge swipe** on a web screen is armed only when the page reported
  `swipeBack` for that layer: a plain return, or a swipeable stage. The stack
  pops first and then calls `__nessieNativeBack()`, adopting the revealed web
  screen in place when the subsequent `nessie:stack-change` arrives so it never
  runs a second pop animation. From iOS 26 a swipe from anywhere leaves a native
  screen; a page scrolls sideways itself, so only its edge does.

## Opening a conversation

From Channels, tapping an unread message or a search result opens the
conversation at the selected message. The native conversation reads the message
target separately from the room, thread and reply address. Links outside the
native conversation’s supported routes open in the web presenter.

A screen opens with what the previous one already knew. The Channels home
remembers its reads for the team (`ChatSeeds`): a conversation's name, star and
menu are in the bar before the push, and the page draws from that directory
while it reads a fresh one. Messages from the last visit show at once. A room a
list already holds opens without waiting for its address.

The seeds live in memory for one admitted team content generation and are
cleared with it.

## Tabs, dialogs and the cases around them

- Choosing a tab shows [its first screen](#every-tab-opens-from-the-app) at
  once. Pressing the tab the person is on returns the home's own conversations
  to the list; the page returns its own screens.
- A dialog or menu the page opens while a native screen is on top shows over
  that screen, and the bar stops taking presses until it closes. Centred
  dialogs use the tab bar clearance published by the shell to keep their
  actions above the bar. A docked keyboard clears that reservation.
- A change decided while UIKit is still moving waits for that motion. A push or
  a pop ends in `didShow`; a sheet closing over the stack (More, the team
  picker, the account) ends without it, so the stack waits on the transition
  itself (`afterTransition`). Without that, a section chosen in More never
  appeared when the page answered before the sheet had closed. Another tab's or
  team's first screen does not wait for a sheet: it takes its place beneath it
  at once, without motion, and what the page reports a moment later does not
  change how (`show`).
- The page starts a session of its own each time it goes somewhere, so the home
  names its new one to the shell every time; **+** belongs to that session.
- A native list tells the page each time rows from a publisher are on screen
  (`presented`). One list view shows several publishers in turn, and each
  counts its revisions from one, so the acknowledgement is keyed by publisher
  and revision. The shell checks a native event against refs kept beside its
  React state, because the list can answer before that state has committed.
- Signed out, the stack shows the page alone, without a bar. Between two
  documents of the same person and team, the tab on screen stays with its rows
  and header.
- When the view leaves the window the WebView goes back to React's wrapper.

## iPad

An iPad has room for two things at once, so the stack is one of two columns
(`PadColumns`, `mobile/modules/nessie-chat/ios/PadColumns.swift`, a
`UISplitViewController`):

| Column | Holds | Drawn by |
| --- | --- | --- |
| List | the app's sections, and over them the list of the section the page stands in | SwiftUI: the shell's tabs, then `MenuColumnView` from the page's `MenuColumn` |
| Detail | the navigation stack described above | native conversations and web screens, as on an iPhone |

The page's rail, its list column and the floating toolbar are gone. The
sections column carries the team switcher and the account; alerts, search, Focus
and the rest of the shell's own controls fold into its More. The Channels list
offers what the iPhone's creation button offers.

What differs from an iPhone:

- **The page stays two columns.** `useNavigationLayout()` is `split` at every
  window width, and the page's own list column is mounted beside the window
  (`NativeListColumn`), not in it: the WebView shows the detail and nothing
  else, so a dialog the page opens is centred in the detail column. The list
  keeps publishing its rows and answering presses; `useNativeCatalogue` skips
  its on-screen test for that one column and marks the message `ownColumn`.
- **The first detail is the floor.** A destination says how deep it sits
  (`depth`, from the surface registry for the `split` layout, where a section's
  root and its details share depth 1). A screen at that depth replaces what
  the detail column shows; only a deeper screen is pushed over it. The floor
  has no Back: the list is the way out. Pressing another row never stacks a
  second conversation over the first.
- **The list column follows the page.** The shell says which section the
  person chose and which one the page stands in (`sections`); the page says
  whether that section has a list (`nessie:stack-list`). The column shows the
  list when both sections agree and the list exists, and the sections
  otherwise: Documents, whose first column is its own browser, and Search, which
  opens over the page. Going back to the sections with the system's control
  moves nothing in the detail.
- **A panel beside a screen keeps its own header.** On the page a `panel`
  header is a second pane of the same screen there, not a screen over it, so it
  is not published to the bar (`ScreenHeader`).
- **A narrow window keeps both columns.** Below 700 points the list comes over
  the detail from the leading edge instead of standing beside it. The columns
  never fold into one stack.
- **The divider between columns holds a resize pill.** Beside a wide detail column,
  tapping or dragging the column seam reveals a centered capsule pill (identical to
  the web sidebar handle) that auto-hides after 4 seconds on touch, adjusts the list
  column width smoothly, and remembers each section's proportional width on device.

Signed out, the page has the whole window, as on an iPhone.

## Checks

- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit "test/native-stack.test.ts"`:
  the hold, the commit, the timeout and the capability.
- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs ui "test/native-stack-viewport.test.ts"`:
  the page holds, swaps and reports on a real stack; a frozen stack keeps its
  screen; an iPad's detail column hands over a deeper screen and swaps a row in place.
- `pnpm --filter @nessie/mobile test`: `native-stack.test.ts` covers the bar
  translation, every icon's symbol, the message parsers and the iPad's sections;
  `native-shell.test.ts` covers what an iPad with its own columns advertises.
- `pnpm --filter @nessie/mobile test:ios-chat` on a Mac runs the
  `section-menus` suite: which rows a cache may show and to whom, a press on
  kept rows, and the shared header. `native-team-picker-session.test.ts` covers
  the held team press.
- In the app, visit every tab, then open it again with the page stopped, still
  loading, and with the Update prompt open. Each tab shows its rows, and the
  header does not redraw.
- Compile `mobile/modules/nessie-chat/ios/ChatPath.swift` with
  `mobile/test/chat-destination/main.swift` using `swiftc` and run the binary
  to check that message links preserve their conversation address and target.
- Run `python3 mobile/test/chat-api-renewal/run.py` on macOS for the focused
  transport check. It compiles the production Swift `ChatAPI` into a temporary
  executable and checks its exact loopback requests. A synthetic 401 waits for
  a same-team replacement bearer, a second 401 stays final, and a refused send
  stays single-attempt even after its grant renews. Pages that retire while
  their reads start must refuse the answer and never abort the app.
- Build the preview app and follow
  [the interface demo](../../interface/README.md#run-the-demo) on a simulator.
  The stack logs what it was told and what it showed at debug level, kinds and
  counts only: `xcrun simctl spawn <udid> log stream --level debug --predicate
  'category == "stack"'`.

### Native Clients addresses

The admin stack and shell both use the [Clients route table](../../admin/src/navigation/native-clients-routes.ts) to resolve addresses.

The installed iOS stack advertises Clients support per section. The admin sends
the complete address, including editor and picker query parameters, through the
same destination and credential grants on phone and iPad. Changes from a native
Clients page to its own query replace the current history entry. Links to other
pages use the standard route action.

An advertised Clients page can use the stack when its web navigation section is
Admin or Channels. This includes channel settings, sales lifecycle and connected
mail. Each connected mailbox in Clients → Inbox → Accounts opens its canonical
Channels Inbox address. The build advertises `connectedMail` for the shared
native Inbox controller, which uses the exact route and selected-team grant for
account, folder, thread and compose. Compose returns to the opening screen on
dismissal. Agent-card links and unsupported query parameters keep their web
presentation.

Inbox, Outreach and Newsletter keep their native screen state for the same
path and admitted user, organisation and team. Filters replace the affected
reads. A replacement grant revalidates protected data within the same scope
before the page exposes it again.

The API reads the selected team from the signed bearer. After a 401, an
in-flight native GET can retry once when the signed-in shell supplies a
replacement for the same grant. Mail and Clients keep their screen state
while that read recovers. The routed composer asks for renewal through its
own grant and keeps its fields and draft. A refused write is reported to
the caller and is never replayed by credential renewal.

The installed shell supplies the admin origin for native previews and public
links. The Google channel setup return is tied to the admitted document's origin
and team prefix.

### Native Finance addresses

The installed module publishes `nativeFinance` separately from navigation tabs.
Only advertise routes the installed module implements. The hosted shell checks
the work app, API origin and full address against this list. SwiftUI uses the
system stack on iPhone and iPad. Android uses Compose pages version 2.
The phone tab root `/finance` uses the native menu when the app advertises
`menu`. Overview opens `/finance/live`. On an iPhone that menu is the Finance
tab's own first screen (`FinanceRootPage`): the sections this person could open
last time are there at once, with the header every tab shares, and each visit
checks access, terms and grants again behind them. What it keeps is addresses
of sections, never an amount or a record. Someone Finance is closed to, or who
has terms to accept, loses the kept rows. The menu checks cash, sales, payroll,
client and settings access independently and keeps the business selection on
every link. Older phones keep the hosted menu. In a tablet split view, both
addresses use the native `home` capability in the detail column. When an
Android tablet has too little space to show the menu column, the section
root shows the native menu again. An explicit entity is resolved within the selected team's active
businesses before loading its ledger. A missing selection never loads the
default business instead.
A ledger record opened with `throughSequence` keeps that version when following
a reversal. The ledger settings tab uses the same module and admission checks
at `/admin/finance?section=ledger`. A month-end link carries only the selected
month and optional business selector. Payroll inclusion is an explicit choice
for a download and does not travel in a link.

The default Finance settings tab at `/admin/finance` belongs to bank
connections. A `bankReturn` ID is a hint to check the caller’s pending consent
with the server. Never take a connection status from a link. The cash book
opens reconciliation at `/finance/live/cash/reconciliation`. A record ID on
the Statements tab identifies a statement. On either line tab it identifies
a bank line. Supplier bills use the supplier ID in the path and the bill ID
in the query. All three views check record ownership on the selected team.

Client links carry the team, current CRM binding and two separately escaped
record identifiers. Validate the source and the viewer’s visible contact
fields again on each page. Read the saved Finance association separately,
so a changed CRM binding cannot replace the client on a financial record.

Invoice drafts use `/finance/live/drafts` or the Drafts tab on Invoices.
The editor uses a UUID for both new and saved drafts. Keep a new draft's
initial selection and each pending write in device storage scoped by sign-in,
team, business entity and draft. A recovery receipt identifies a previous
write. Read the draft again before taking its revision as current.

Payments received use `/finance/live/settlements` and a payment UUID for
detail. A filtered list retains the original debtor and all three ledger
cutoffs across pages. The list accepts a receipt review in `proposal` and
an allocation, reversal or refund review in `applicationProposal`. Live
issued credits share the same allocation controls. Historical credit
views keep their original cutoff and cannot start new applications.

A pending payment operation belongs to one signed-in session and ledger.
Its original key, reviewed facts and expected result stay together across
both source screens. A recovery check can verify a committed receipt or
allow a deliberate retry of the same command after a confirmed absence.

The issuer editor accepts `/admin/finance?section=issuer` and
`/finance/live/issuer`. Both preserve the selected business, the identity,
tax, appearance or series tab, and a proposal ID. The first configuration
can allocate a ledger. The recovery key therefore includes the selected
business before the ledger exists. A competing initial setup requires a
server reconciliation before the editor can reapply touched fields.
Logo uploads and sample PDFs use that same business selection.

Staff payroll opens at `/finance/live/payroll`. Check people and run access
separately. The People list opens an employee's contract, dated tax facts
and correction requests. A contract correction can open the affected pay
runs. Run approvals retain the reviewed version. Payments also retain the
payment history version and use the reporting time zone for the payment date.
Employee payslips require personal verification even when the employee can
review other people's pay.

People, amounts and hours imports share a column mapping and preview flow.
A change to the mapping or a row decision invalidates the previous preview.
Import receipts keep their target and the hours query when reopened. The
original upload and undo action both require a fresh history read.

Unsupported addresses, old binaries and explicit web presentation keep the
hosted page. A Finance section in the menu alone confers no access.

Keep `packages/screen-bar/src/finance.ts`, Swift `FinanceRoute` and Android's
module constants and destination selector aligned. Check each addition with
the [native Finance flows](../testing/finance-native.md).

## Native Dev addresses

A build that hands Clients over can hand Dev over the same way. It advertises
the Dev screens it draws as `nativeDev`; the page claims the stack for every
Dev page with the same destination flag Clients uses, sends the five native
addresses as `chat` destinations and the rest of Dev as web screens. The
addresses, the tabs that stay the page's and the iPad's first detail are in
[the Dev section](../standards/dev-section.md#in-the-phone-apps). Dev has no
landscape column, so a phone held sideways shows it on the page.
