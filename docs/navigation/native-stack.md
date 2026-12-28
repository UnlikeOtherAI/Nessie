# The native stack

Chapter of [Navigation](overview.md). No web page, web engine or JavaScript screen controllers (`pnpm lint:no-web-engine`); desktop contract: [native shell](native-shell.md). iOS: 1 `UINavigationController` (`PhoneStackHost`, `mobile/modules/nessie-chat/ios/PhoneStack.swift`; iPad adds sections+list). Android: [Compose pages](../testing/android-compose-pages.md).

| Screen | iOS | Android |
| --- | --- | --- |
| Channels home | `ChannelsHomeView` | Compose (same reads) |
| Section list | `MenuColumnView` (core `MenuColumn`) | Compose (same model) |
| Page / conversation | SwiftUI | Compose |
| Admin / Settings page | SwiftUI (`AdminPage` & `Admin/*`) | Compose (`AdminPage` & `admin/*`) |

## The app core

`mobile/src/core` (`mobile/src/core/*.test.ts`):
- State: `navigation/reducer.ts` (1 history/tab + 1 sheet). `NavigationController` applies team sections, resolves `@nessie/screen-bar` presenters, persists cold-start addresses, pushes parents under links; unmatched → "can't open this here" + Back.
- One-time params (`intentOf`): pairing code, sign-in request, call, fragments excluded from history/messages/storage/logs (1st showing only).
- Grants (`grants.ts`): per-screen; bearer passes session store → native module only; owner msgs sent post-admission; closed screen keeps grant until slide-out ends.
- iOS: `StackPublisher` sends `core` once, then full tab history as `stack`. Tap pushes immediately; counter matched vs `answered` drops stale answers.
- Android: `AndroidScreens` mounts open + beneath + top of recent tabs (instant Back).
- Hold (`navigation/hold.ts`): `/billing-hold` covers all except `/admin/billing` during UOA hold (history kept).
- Lists (`menu-sources.ts`): Clients, Dev, Admin, Your settings = core models; Channels, Projects, Finance read directly.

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

Uniform iOS bar appearance; pushed items set pre-push. iPhone Channels leading item: 44 pt UIKit button sized by SwiftUI team pic/name/chevron; truncates long names so Alerts/More, Focus, Account stay reachable; forwards team picker; touch stays below status region. Other iPhone tab roots use the same team switcher, Alerts, Focus and account actions; Focus changes the person's existing setting. Finance Overview opens from the Finance list, so Back returns there. Regression ([fixture server](../../mobile/test/tablet-native/README.md)):
```sh
node mobile/test/tablet-native/create-ios-project.mjs \
  .native-verification/phone-channels-toolbar \
  mobile/test/phone-channels-toolbar/PhoneChannelsToolbarTests.swift
```
Run `NativeTabletTests` on iPhone simulator (upper/lower leading/middle/trailing taps, adjacent controls, status swipe).

## Back

Keep the last admitted view and scroll position while a returning page checks for changes. Scope retained data to the signed-in user, organisation, team and generation. A renewed transport restarts the reader. A definitive refusal clears the protected content. Keep the existing exclusions for sensitive screens and the memory-pressure limits.

Conversation tabs occupy the top of the page through access checks, loading and errors. Only an uncached transcript enters from above over 200 ms, respecting reduced motion. A cached transcript, including an empty one, uses its sync timestamp for the next delta. A missing timestamp or overflow needs a fresh page. Keep paginated lists visible during revalidation and reserve loading indicators for first reads and explicit paging.

Follows core history. iOS pops immediately → `popped`; iOS 26 swipe-anywhere except horizontal scrollers. Android: `PageBackHandler` → Admin internal step → screen. Unsaved work prompts.

## Opening a conversation

Unread/search opens at target msg (read separately from room/thread/reply address). `ChatSeeds` (in-memory per team content generation, cleared w/ it) caches name/star/menu/last msgs so known rooms push immediately pre-fetch.

## Tabs, dialogs and the cases around them

- Tab switch dissolves & restores state; reselect active tab pops to root.
- Push/pop ends in `didShow`; sheet close (More/team picker/account) waits via `afterTransition`.
- What a page presents (sheet, question) closes when another screen takes its place, as after a link or a notification: `StackPageController`.
- Signed out/loading: `NativeShellFrame` `front` covers stack.

## iPad

`PadColumns` (`mobile/modules/nessie-chat/ios/PadColumns.swift`, `UISplitViewController`): List (sections + list, team switcher, account, alerts/search/Focus/More, Channels create btn) + Detail (nav stack).
- Floor (`layout.besideList`): section root & details share slot 0; row replaces floor; deeper push; no Back. A `parent: 'origin'` detail of depth ≥2 always pushes (crew opened from a shift → Back to the shift), and the list marks the nearest page beneath such details (`placeOf`).
- `padListOf` (`stack-publisher.ts`): core list, native self-reading list, Channels list, or none (Documents, Search). System control to sections leaves detail intact.
- Narrow (<700 pt): list overlays leading edge (never 1 stack).
- Resize pill: centered seam capsule, auto-hides 4 s on touch, persists proportional width/section.
- Large-phone landscape: Clients-only 2nd column (`PhoneStackClientsColumn.swift`); rotate keeps controller/address; portrait keeps conversation + Back.

## Older phones

`nativeStack: 1` (`supportsNativeStack()`, `admin/src/lib/native-shell.ts`):

| Message | Payload |
| --- | --- |
| `nessie:chat-preview { destination }` | `menu`\|`chat`\|`web`, `key`, `address`, `parent`, `depth`, `generation` |
| `nessie:stack-change` | `id`, `direction`, `from`, `to`; waits `window.__nessieStackCommit(id)` ≤ `NATIVE_STACK_COMMIT_TIMEOUT_MS` |
| `nessie:stack-painted` | `id` or `key` |
| `nessie:stack-state` | `layerKey`, `swipeBack` |
| `nessie:screen-bar`, `nessie:menu-column`, `nessie:channel-panel` | bar, list, panel |
| `nessie:stack-list` | iPad section or `null` |

Web disables transitions/edge swipe; `frozen` keeps covered layers; iPad forces `useNavigationLayout()`=`split` w/ `NativeListColumn`. Unadvertised addresses/queries stay on web.

## Checks

- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit "test/native-stack.test.ts"` & `ui "test/native-stack-viewport.test.ts"`
- `pnpm --filter @nessie/mobile test`
- `swiftc` `mobile/modules/nessie-chat/ios/ChatPath.swift` + `mobile/test/chat-destination/main.swift`, run
- `python3 mobile/test/chat-api-renewal/run.py` (macOS: 401 native bearer renews 1×; other bearer waits same-team replacement; 2nd 401 final; refused send never replayed; retired page refuses response w/o abort)
- `python3 mobile/test/session-authority/run.py` (macOS) + `node packages/mobile-ui/android/scripts/verify.mjs -p ../../../mobile/test/session-authority/android test`
- Demo: [interface demo](../../interface/README.md#run-the-demo); logs: `xcrun simctl spawn <udid> log stream --level debug --predicate 'category == "stack"'`

### Native Clients addresses

Registry: `packages/screen-bar/src/clients.ts` (own query change replaces entry; other links push). Channel settings/sales lifecycle/connected mail live in Admin/Channels; Clients → Inbox → Accounts opens canonical Channels Inbox; Compose dismiss returns to opener. Inbox/Outreach/Newsletter keep state for same path+user/org/team (filters replace reads; new grant revalidates protected data). API reads team from signed bearer: 401 renews read 1× (keeps state/draft); refused write never replayed.

### Native Finance addresses

Registry: `packages/screen-bar/src/finance.ts` (sync w/ Swift `FinanceRoute` + Android constants/selector; [native Finance flows](../testing/finance-native.md)). Other Admin routes open natively in `AdminPage` with no JavaScript controller. Menu grants no access.
- Root/entities: `/finance` (phone menu), `/finance/live` (Overview; tablet beside-list shows home for both; narrow Android tablet reverts root to menu). Gates cash/sales/payroll/client/settings independently; explicit business resolved in team's active businesses (missing never defaults).
- Ledger/month-end: `throughSequence` kept across reversals; ledger settings `/admin/finance?section=ledger`; month-end carries month + optional business (payroll inclusion = explicit download choice, not URL).
- Bank/cash/bills: `/admin/finance` defaults bank connections (`bankReturn` ID checks pending consent server-side; `entityId` beside it names the business that started it). Reconciliation `/finance/live/cash/reconciliation` (Statements ID=statement; line tab ID=bank line). Supplier bills: supplier path ID, bill query ID. Team ownership checked on all 3.
- Client links: team, CRM binding, 2 separately escaped record IDs; revalidate source + visible fields/page; saved Finance assoc read separately.
- Invoice drafts: `/finance/live/drafts` or Invoices → Drafts; UUID new+saved; initial selection + pending writes stored per sign-in/team/business/draft; recovery receipt re-reads draft.
- Settlements: `/finance/live/settlements` + payment UUID; retains debtor + 3 ledger cutoffs across pages; accepts `proposal` (receipt) & `applicationProposal` (alloc/reversal/refund). Live issued credits share controls; historical keep cutoff (no new apps). Pending op bound to session+ledger w/ key/facts/expected result; recovery verifies receipt or retries after confirmed absence.
- Issuer: `/admin/finance?section=issuer` & `/finance/live/issuer` (business, identity/tax/appearance/series tab, proposal ID). First setup may allocate ledger → recovery key includes business pre-ledger; competing setup requires reconciliation. Logo/PDFs share business.
- Payroll: `/finance/live/payroll` (separate people + run access). Contract/dated tax facts/corrections (opens affected runs); approvals keep reviewed version; payments keep history version + reporting TZ date; payslips need personal verification.
- Imports (people/amounts/hours): shared mapping+preview (mapping/row change invalidates preview); receipts keep target + hours query; upload & undo require fresh history read.

## Native Dev addresses

Registry: `packages/screen-bar/src/dev.ts` ([Dev section](../standards/dev-section.md#in-the-phone-apps)). No landscape column.
