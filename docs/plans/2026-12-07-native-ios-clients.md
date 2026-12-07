# Native Clients on iOS

Status: in progress (dictator, 2026-12-07). Every Clients page on iPhone and iPad
becomes a SwiftUI screen on the native stack. Nothing in Clients stays a web page
on an iOS build that advertises the section.

Read [the native stack](../navigation/native-stack.md) and
[the native shell contract](../navigation/native-shell.md) first. This plan uses
the same admission, ledger and bar as native Channels (commit `18706be989`).

## How a Clients address becomes a native screen

1. The iOS build lists the sections it draws: `ClientsSection.nativeSections`
   (`mobile/modules/nessie-chat/ios/Clients/ClientsRoute.swift`). A section is in
   the list only when its screen type says `static let isNative = true`.
2. The module exports the list as the `clientsSections` constant. The React
   Native shell injects it as `window.__nessieNativeShell.nativeClients`, and only
   on builds with the native stack and chat preview
   (`mobile/src/lib/native-shell.ts`).
3. The page maps each address to its section
   (`admin/src/layouts/admin-shell/native-clients-routes.ts`).
   `isNativePhoneChatRoute` admits the address when the shell advertised that
   section. The page then mounts `NativePhoneChat` with the address, the same
   way it does for a conversation.
4. The stack pushes a `ChatScreenController`. For a Clients address it draws
   `ClientsPage` (`Clients/ClientsPage.swift`), not the conversation page.
   `ClientsPage` parses the address into a `ClientsRoute` and passes it to the
   section's screen.

The admin unit test `test/native-clients-routes.test.ts` checks that the page's
section names match the Swift enum.

Android, tablets without the native stack, store builds and the web are not
affected. They never receive `nativeClients`.

## Sections

| Section (`ClientsSection`) | Swift folder | Addresses |
| --- | --- | --- |
| `dashboard` | `Clients/Dashboard` | `/comms/dashboard`, `/comms/tasks`, `/comms/tasks/:taskId` |
| `inbox` | `Clients/Inbox` | `/comms/inbox`, `/comms/conversations/:id`, `/comms/conversations/:id/client` |
| `outbox` | `Clients/Outbox` | `/comms/outbox`, `/comms/outbox/:itemId` |
| `contacts` | `Clients/Contacts` | `/comms/customers` (people, stages, lists, unlinked, suggestions), `/comms/customers/:contactId` |
| `addContacts` | `Clients/AddContacts` | The Contacts "+" menu: `/compose/clients-contacts`, `/compose/clients-list` |
| `records` | `Clients/Records` | `/comms/customers/:provider/:teamId/:recordId`, `/comms/objects/...`, `/comms/records/...` |
| `crmSettings` | `Clients/CrmSettings` | `/comms/profile-model/...`, `/comms/fields/:kind`, `/comms/crm-settings`, `/comms/sales-lifecycle` |
| `businesses` | `Clients/Businesses` | `/comms/businesses`, `/comms/businesses/:provider/:teamId/:recordId`, `/comms/locations` |
| `newsletter` | `Clients/Newsletter` | `/comms/newsletter` (all tabs), `/comms/newsletter/campaigns/:campaignId` |
| `newsletterContent` | `Clients/NewsletterContent` | `/comms/newsletter/campaigns/:campaignId/content` |
| `forms` | `Clients/Forms` | `/comms/newsletter/forms/:formId`, `/comms/contact-forms`, `/comms/contact-forms/:formId` |
| `outreach` | `Clients/Outreach` | `/comms/outreach`, `/comms/outreach/batches/:batchId`, `/comms/outreach/templates/:templateId` |
| `accounts` | `Clients/Accounts` | `/comms/accounts`, `/comms/accounts/:id`, `/comms/accounts/:id/activity/...` |
| `connect` | `Clients/Connect` | `/comms/accounts/connect`, the Inbox "+" (`/compose/clients-channel`) |
| `settings` | `Clients/Settings` | `/comms/saved-replies`, `/comms/email-tracking`, `/comms/translation-settings`, the intro (`/compose/clients-intro`) |
| `mail` | `Clients/Mail` | `/mail`, `/mail/:source/:accountId`, `.../threads/:threadId`, `.../compose` |
| `calendar` | `Clients/Calendar` | `/calendar` |

The Clients section list (the menu column) is already native: `MenuColumnView`
draws the page's `MenuColumn`. Rows whose web handler opens a dialog (add
contacts, new list, add channel, delete list) move to native sheets in their
owning section.

## Writing a section

Each section owns its folder and nothing else, apart from the narrow shared
edits listed below. Within the folder:

- **Screen entry.** Keep `Clients<Name>Screen` and its `route`. Branch on
  `route.parts` and `route.query` to choose the list, detail or sheet. Set
  `static let isNative = true` only when every address in the section's row
  above works natively.
- **Data.** Use the screen's `ChatAPI` (`@Environment(\.clients)` gives
  `ClientsContext.api`). Call the same `/api/...` endpoints and payloads as the
  admin facades for that page (`admin/src/facades/...`, `admin/src/components/features/comms/...`).
  Do not add server endpoints unless the web has no equivalent. If you must add
  one, say why in your report.
- **Navigation.** Use `context.open(path)` to go anywhere and `context.back()`
  to leave. Build addresses with `ClientsLink.path([...], query:)` and API paths
  with `ClientsLink.api(...)`. Keep filters and tabs as local `@State`, seeded
  from the route's query. Do not rewrite the address for them.
- **Bar.** Call `.clientsBar(title, actions:, perform:)` once, on the screen's
  root view. Inline actions become bar buttons. Menu actions fold into More.
  An action with `children` becomes a pull-down, such as a filter.
- **States.** Use `ClientsAsyncContent` for read and retry, and
  `ClientsEmptyView` and `ClientsErrorView` for empty and failed states. Run
  writes through `clientsPerform` so failures show a notice. Use `ChatAvatar`
  for every person, agent or business picture. Use `ClientsChip`,
  `ClientsRow`, `ClientsDate` and `ClientsNumber` for chips, rows, dates and
  numbers.
- **Native idioms.** Use `List`/`Form` with system sections, swipe actions for
  row actions, `.searchable` for search, `.refreshable` for refresh, `Menu`
  for choices, `.sheet` for creation and editing, `.confirmationDialog` for
  destructive confirmation, `ShareLink` for sharing, and
  `ASWebAuthenticationSession` for a provider sign-in. Do not use a WebView,
  `SFSafariViewController` or "Open in web". Use `ClientsContext.openExternal`
  only for third-party https content, such as a customer's website.
- **Strings.** Put every visible string in the section's
  `Clients<Name>.xcstrings`, translated into en, en-GB, en-US, cs, de, fr, it and
  es. Read strings with `LC(.<section>, "literal")` or
  `LCF(.<section>, "literal %lld", n)`. Use the wording the web uses: copy it
  from `admin/src/i18n/locales/<lang>/*.json` where it exists.
  `node scripts/lint-translations.mjs` must pass.
- **Accessibility.** Every control has a label. Every row reads as one
  sentence. Dynamic Type works up to accessibility sizes. Identifiers start
  with `nessie.native.clients.<section>.`.
- **Authority.** Show only what the API returns for the selected team. Do not
  hide or reveal anything based on client-side guesses about roles. Use the
  capability flags the API sends, as the web does.

### Shared edits a section may make

- `admin/src/layouts/admin-shell/native-clients-routes.ts`: only the section's
  own entry.
- A web doorway that opens a dialog. Change it to open the section's native
  route when `isNativeClientsRoute(...)` holds, and leave the web path
  unchanged otherwise.
- `mobile/src/components/NativeChatPreview.tsx` `presentsCreation`, for a
  section that presents a `/compose/clients-*` sheet.
- `Clients/ClientsKit.swift`: add to it only when two sections need the same
  thing. Name the addition in the report so the orchestrator can reconcile it.

## Checks

- `node scripts/lint-translations.mjs`
- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit test/native-clients-routes.test.ts test/native-chat-location.test.ts`
- `pnpm --filter @nessie/mobile test` (`src/lib/native-shell.test.ts`)
- Compile the module for the iOS simulator through the shared lane:
  `scripts/ios-clients-lane.sh <your worktree>`. The script serialises builds on
  dictator (Builderella was unreachable when this plan was written) and prints
  the Swift errors.
- Hands-on: open each address on the iPhone simulator and the iPad simulator
  with the preview build. Covers the main path, the empty state, a failed
  request and the iPad detail column. The orchestrator does this on the
  integrated build. The pull request records what was exercised.
