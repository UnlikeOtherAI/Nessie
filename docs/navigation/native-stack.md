# The native stack

Chapter of [Navigation — how it is done](overview.md). How the iOS and Android
apps decide what is open and draw it. They have no web page, no web engine, and
no JavaScript screen controllers (`pnpm lint:no-web-engine`). What the admin
still says to desktop is in [the native shell contract](native-shell.md).

On iOS one `UINavigationController` (`PhoneStackHost`,
`mobile/modules/nessie-chat/ios/PhoneStack.swift`) draws every screen and the one
bar above them. An iPad keeps that stack for the detail and has a column for the
sections and a section's list ([iPad](#ipad)). Android draws the same addresses
as [Compose pages](../testing/android-compose-pages.md).

| Screen | iOS | Android |
| --- | --- | --- |
| Channels home | `ChannelsHomeView` | Compose, from the same reads |
| A section's list | `MenuColumnView`, from a `MenuColumn` of the core | Compose, from the same model |
| A page or a conversation | SwiftUI | Compose |
| An Admin or Settings page | SwiftUI (`AdminPage` & `Admin/*`) | Compose (`AdminPage` & `admin/*`) |

## The app core

`mobile/src/core` decides what is open.

- **State.** `navigation/reducer.ts` keeps one history per tab and one sheet.
  `NavigationController` applies the team's sections to an address, resolves it
  in the shared presenter tables of `@nessie/screen-bar`, and saves addresses
  for the next cold start. A link opens with its parents beneath it. An address
  no presenter draws shows "can't open this here" under its own Back; it never
  opens a page.
- **One-time parts of an address.** A pairing code, a sign-in request, a call
  and every fragment stay out of the history, the native messages, storage and
  the log. `intentOf` hands them to the screen for its first showing only.
- **Session first.** Every open screen has a grant of its own (`grants.ts`). The
  bearer goes from the session store to the native module and nowhere else. A
  message that names an owner is sent after that owner was admitted, and a
  closed screen keeps its grant until it has slid away.
- **iOS.** `StackPublisher` sends `core` once, then the tab's whole history as
  one `stack` message whenever it changes. A tap pushes at once. The stack
  counts its requests, the core names the last one it had seen in `answered`,
  and the stack ignores an older answer.
- **Android.** Compose keeps no history, so `AndroidScreens` says which screens
  stay mounted: the open one, the one beneath it and the top of each tab used
  lately. Back shows the screen beneath without building it.
- **In front of every screen.** While UOA holds the organisation's access,
  `/billing-hold` covers everything but `/admin/billing` (`navigation/hold.ts`).
  The history beneath stays, so a person goes on where they were.
- **Lists.** Clients, Dev, Admin and Your settings are menu models drawn by the
  native lists (`menu-sources.ts`). Channels, Projects and Finance read for
  themselves.

What each native request does now, and who owns it, is in
[native actions](../done/2026-12-24-native-without-webview/native-actions.md).
Tests: `mobile/src/core/*.test.ts`.

## Nessie Family

The family app is the same core, stack and session with the family's sections
and look. What differs:

- **Its own chrome.** `navigation/family-chrome.ts` says which sections stand in
  the bar or the column, and `FamilyChrome.swift` / `FamilyChrome.kt` draw them
  with `packages/family-ui`. A section's first screen draws its own header; the
  bar above the stack shows only over a deeper screen.
- **Who is looking.** `theme/palette.ts` sends `view` (grown-up, child or young)
  and `people` (each person's colour) with the palette. `dressFamily()` turns
  them into the shared native library's `NessieLook`, so a shared screen, such as
  a conversation, takes the family look without a copy of it.
- **Landing.** An address of a section the person may not open (Safe or Parents
  for a child) lands on Home.
- **Nothing private is kept.** Safe, a child's chats and Plan stay out of the
  page cache.

The journeys are in
[the native family screens](../testing/focused-gates/family-native.md).

## The bar

The iOS bar has one appearance for every screen, set on the bar itself, so a
control never arrives in one colour and settles in another. A pushed screen has
its items before the push.

On iPhone Channels, the leading toolbar item hosts a UIKit button with a
44-point height. The SwiftUI team picture, name and chevron size the button.
Long names use the available leading space so Alerts, Focus and Account stay reachable. The button
forwards the existing team-picker action to the shell. Its touch region stays
inside the navigation bar, below the system status region.

Other iPhone tab roots use the same team switcher, Alerts, Focus and account
actions. Focus changes the signed-in person's existing setting. Finance
Overview opens from the Finance list, so Back returns to that list.

For a coordinate regression, use an iPhone build against the
[fixture server](../../mobile/test/tablet-native/README.md). The test signs in when
it has to, and opens Channels from the tab bar if the app starts in another section.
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

## Back

Back, the edge swipe and Android's Back key follow the core's history. On iOS a
native screen pops at once: UIKit reports `popped` and the history follows. From
iOS 26 a swipe from anywhere leaves a screen, except one that scrolls sideways
itself. On Android a step inside a page (`PageBackHandler`) goes first, then a
step inside an Admin screen, then the screen. A page with unsaved work asks
before it closes.

## Opening a conversation

From Channels, tapping an unread message or a search result opens the
conversation at the selected message. The native conversation reads the message
target separately from the room, thread and reply address.

A screen opens with what the previous one already knew. The Channels home
remembers its reads for the team (`ChatSeeds`): a conversation's name, star and
menu are in the bar before the push, and the page draws from that directory
while it reads a fresh one. Messages from the last visit show at once. A room a
list already holds opens without waiting for its address.

The seeds live in memory for one admitted team content generation and are
cleared with it.

## Tabs, dialogs and the cases around them

- Choosing a tab replaces the stack with a short dissolve and shows it as the
  person left it. Pressing the tab they are on goes back to its first screen.
- A change decided while UIKit is still moving waits for that motion. A push or
  a pop ends in `didShow`; a sheet closing over the stack (More, the team
  picker, the account) ends without it, so the stack waits on the transition
  itself (`afterTransition`).
- Signed out, or while the session is on its way, the way in stands in front of
  the whole stack (`NativeShellFrame`, `front`).

## iPad

An iPad has room for two things at once, so the stack is one of two columns
(`PadColumns`, `mobile/modules/nessie-chat/ios/PadColumns.swift`, a
`UISplitViewController`):

| Column | Holds |
| --- | --- |
| List | the app's sections, and over them the list of the section that is open |
| Detail | the navigation stack described above |

The sections column carries the team switcher and the account; alerts, search
and Focus are beside them or in its More. The Channels list offers what the
iPhone's creation button offers.

What differs from an iPhone:

- **The first detail is the floor.** The core resolves an address for a layout
  that stands beside its list (`layout.besideList`), where a section's root and
  its details share the first place. Another row replaces that detail; only a
  deeper screen is pushed over it. The floor has no Back: the list is the way
  out.
- **The list column follows the core.** `padListOf` (`stack-publisher.ts`) names
  the list of the open address: one the core draws, a native one with its own
  reads, the Channels list, or none, as for Documents and Search. Going back to
  the sections with the system's control moves nothing in the detail.
- **A narrow window keeps both columns.** Below 700 points the list comes over
  the detail from the leading edge instead of standing beside it. The columns
  never fold into one stack.
- **The divider between columns holds a resize pill.** Beside a wide detail column,
  tapping or dragging the column seam reveals a centered capsule pill that auto-hides after 4 seconds on touch, adjusts the list
  column width smoothly, and remembers each section's proportional width on device.

An iPhone with the large-phone landscape layout has a second column in Clients
only (`PhoneStackClientsColumn.swift`): the menu stands beside the detail.
Rotating keeps the address and the detail's controller, and portrait leaves an
open conversation in place with Back.

## Older phones

Builds from before the core advertise `nativeStack: 1` and lend their one admin
document to such a stack. `admin/` keeps answering them:

| From the page | Carries |
| --- | --- |
| `nessie:chat-preview { destination }` | the presenter (`menu`, `chat`, `web`), history `key`, `address`, `parent`, `depth`, `generation` |
| `nessie:stack-change` | `id`, `direction`, `from`, `to`: the page waits for `window.__nessieStackCommit(id)` before it shows another layer, at most `NATIVE_STACK_COMMIT_TIMEOUT_MS` |
| `nessie:stack-painted` | the change `id`, or the history `key`: the screen that waited may show the document |
| `nessie:stack-state` | `layerKey`, `swipeBack`: whether the edge swipe may leave this layer |
| `nessie:screen-bar`, `nessie:menu-column`, `nessie:channel-panel` | the bar, a list, or a panel |
| `nessie:stack-list` | on an iPad, the section whose list is shown, or null |

While `supportsNativeStack()` (`admin/src/lib/native-shell.ts`) is true the page
runs no transition and arms no edge swipe, and `frozen` keeps a covered layer as
it is. On an iPad `useNavigationLayout()` is `split` at every width and the
page's own list column is mounted beside the window (`NativeListColumn`). Those
phones advertise the addresses they draw per section; the page keeps every other
one, and never hands over an address or query they did not name.

## Checks

- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit "test/native-stack.test.ts"`
  and `ui "test/native-stack-viewport.test.ts"`: the page's half for older phones.
- `pnpm --filter @nessie/mobile test`: the core's history, grants, menus and
  links, and `native-stack.test.ts` for the iPad's sections.
- Compile `mobile/modules/nessie-chat/ios/ChatPath.swift` with
  `mobile/test/chat-destination/main.swift` using `swiftc` and run the binary
  to check that message links preserve their conversation address and target.
- Run `python3 mobile/test/chat-api-renewal/run.py` on macOS for the focused
  transport check. It compiles the production Swift `ChatAPI` into a temporary
  executable and checks its exact loopback requests. A 401 on a bearer that the
  native session issued renews it natively and repeats the request once. A 401
  on any other bearer waits for a same-team replacement from the core. A second
  401 stays final, and a refused send stays single-attempt even after its grant
  renews. Pages that retire while their reads start must refuse the answer and
  never abort the app.
- Run `python3 mobile/test/session-authority/run.py` on macOS, and
  `node packages/mobile-ui/android/scripts/verify.mjs -p ../../../mobile/test/session-authority/android test`,
  for the native session: rotation, lost answers, accounts, teams and sign-out.
- Build the app and follow
  [the interface demo](../../interface/README.md#run-the-demo) on a simulator.
  The stack logs what it was told and what it showed at debug level, kinds and
  counts only: `xcrun simctl spawn <udid> log stream --level debug --predicate
  'category == "stack"'`.

### Native Clients addresses

`packages/screen-bar/src/clients.ts` is the one list of Clients addresses. The
core resolves an address in it, with editor and picker query parameters, on every
device. A change of a page's own query replaces the current entry. Links to other
pages are opened as new screens.

Some Clients pages belong to Admin or Channels, such as channel settings, the
sales lifecycle and connected mail. Each connected mailbox in Clients → Inbox →
Accounts opens its canonical Channels Inbox address. Compose returns to the
opening screen on dismissal.

Inbox, Outreach and Newsletter keep their native screen state for the same
path and admitted user, organisation and team. Filters replace the affected
reads. A replacement grant revalidates protected data within the same scope
before the page exposes it again.

The API reads the selected team from the signed bearer. After a 401, a read
renews the session natively and retries once. Mail and Clients keep their screen
state while that read recovers. The routed composer keeps its fields and draft. A
refused write is reported to the caller and is never replayed by a renewal.

### Native Finance addresses

`packages/screen-bar/src/finance.ts` is the one list of Finance addresses, drawn
in SwiftUI and Compose. Finance settings paint directly from the Finance API.
Other Admin routes open natively in `AdminPage` with no JavaScript controller.
On a phone `/finance` is the native menu, and Overview opens `/finance/live`. The
menu checks cash, sales, payroll, client and settings access independently and
keeps the business selection on every link. Beside the list on a tablet, both
addresses show the home screen in the detail column. When an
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

A Finance section in the menu alone confers no access.

Keep `packages/screen-bar/src/finance.ts`, Swift `FinanceRoute` and Android's
module constants and destination selector aligned. Check each addition with
the [native Finance flows](../testing/finance-native.md).

## Native Dev addresses

`packages/screen-bar/src/dev.ts` is the one list of Dev addresses. What each one
shows is in [the Dev section](../standards/dev-section.md#in-the-phone-apps).
Dev has no landscape column.
