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
and Admin use the phone stack at full width in either orientation. In landscape
Admin requires a build with the scoped stack, chat preview and an installed Admin
presenter for the address. Rotation keeps the current address and its filters,
including a selected settings tab.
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
| Channels home | SwiftUI (`ChannelsHomeView`) | its own team, history, Focus and account controls |
| A section's list | SwiftUI (`MenuColumnView`), from the page's `MenuColumn` | the page's screen-bar descriptor for that list |
| A conversation | SwiftUI (`NativeChatPage`) | UIKit items set before the push |
| A web page | the live admin document | the page's screen-bar descriptor |

The bar has one appearance for every screen, set on the bar itself. A control
never arrives in one colour and settles in another.

On iPhone Channels, the leading toolbar item hosts a UIKit button with a
44-point height. The SwiftUI team picture, name and chevron size the button.
Long names use the available leading space so Alerts, Focus and Account stay reachable. The button
forwards the existing team-picker action to the shell. Its touch region stays
inside the navigation bar, below the system status region.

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
letters of the visible name and the chevron. Check that the adjacent
Alerts or More, Focus and account controls open or act independently and that a
swipe from the system status region still opens the system panel.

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

- Choosing a tab replaces the stack with a short dissolve. Pressing the tab
  the person is on returns the home's own conversations to the list; the page
  returns its own screens.
- A dialog or menu the page opens while a native screen is on top shows over
  that screen, and the bar stops taking presses until it closes. Centred
  dialogs use the tab bar clearance published by the shell to keep their
  actions above the bar. A docked keyboard clears that reservation.
- A change decided while UIKit is still moving waits for that motion. A push or
  a pop ends in `didShow`; a sheet closing over the stack (More, the team
  picker, the account) ends without it, so the stack waits on the transition
  itself (`afterTransition`). Without that, a section chosen in More never
  appeared when the page answered before the sheet had closed.
- A native list tells the page each time rows from a publisher are on screen
  (`presented`). One list view shows several publishers in turn, and each
  counts its revisions from one, so the acknowledgement is keyed by publisher
  and revision. The shell checks a native event against refs kept beside its
  React state, because the list can answer before that state has committed.
- Signed out, loading, or between documents the stack shows the page alone,
  without a bar.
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
On Android the session adapter forwards the installed module’s own section list.
Finance settings paint directly from the Finance API. Only routes that the installed
registry identifies with an `adminPage` grant wait for a native Admin snapshot.
Only advertise routes the installed module implements. The hosted shell checks
the work app, API origin and full address against this list. SwiftUI uses the
system stack on iPhone and iPad. Android uses Compose pages version 2.
The phone tab root `/finance` uses the native menu when the app advertises
`menu`. Overview opens `/finance/live`. The menu checks cash, sales, payroll,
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
