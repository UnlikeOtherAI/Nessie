# Android Compose pages

Android presents the same destinations as the SwiftUI app inside the Expo shell. Each
destination has one entry point in the package `works.nessie.chat` under
`mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/`. Keep each family in
its own subdirectory with the same package. Use internal visibility for entry points and
private visibility for file-local code. Prefix shared types and functions by feature.

The entry points below are `@Composable internal fun Name(session: PageSession)`.
The shell owns the route registry, including legacy addresses and sheet presentation.

| Directory | Entry points | SwiftUI reference |
| --- | --- | --- |
| home | ChannelsPage, AccountPage, CreationPage | ChannelsHome, ChatAccountMenu, creation sheets |
| conversation | ConversationPage | ChatPage, room, thread, replies, info, tools, files, search, research |
| cards | ConversationCards (signature below) | ChatCardCatalogue and all card presentations |
| dev | DevPage | DevRoute |
| mail | MailPage | ClientsMail and mail/, including Channels inbox mail routes |
| calendar | CalendarPage | ClientsCalendar |
| inbox | ClientInboxPage | ClientsInbox and conversation client details |
| work | ClientWorkPage | ClientsWork dashboard, setup and suggestions. Task pages are in TaskPages.kt |
| contacts | ContactsPage | ClientsContacts and contact/list creation |
| records | RecordsPage | ClientsRecords, ClientsRecordFinance, businesses and locations |
| settings | ClientSettingsPage | ClientsSettings including CRM settings and intro |
| accounts | AccountsPage | ClientsAccounts including connect |
| newsletter | NewsletterPage | ClientsNewsletter including content |
| forms | FormsPage | ClientsForms including newsletter forms |
| outreach | OutreachPage | ClientsOutreach including outbox |

The conversation calls `ConversationCards(session: PageSession, message: JSONObject,
channelId: String, threadId: String, onRefresh: () -> Unit)` with the full message wire
object. All navigation uses `session.open(path)` or `session.emit("back")`. Use
`session.emit("present-web")` only for an explicit Open in web action. Page actions
carry the owner and are ignored after retirement.

## Data and lifecycle

- Read the decoded segments and query from `session.uri`. Validate any team in the URL
  against `session.route.team` before a request. Encode each server identifier with
  `segment` and build queries with `Uri.Builder`. The owner, user, organization, team,
  generation and path identify a grant. Only the native transport can read the bearer.
- `session.exchange(path, method = "GET", body = null)` returns the full JSON envelope.
  Pass a JSONObject or JSONArray as body. `session.page(path, body)` chooses GET or
  POST. `session.get(path)` and `session.post(path, body)` return an object from data.
  For arrays use `session.page(path).rows("data")`. See PageRoute.kt for events, files,
  scope metadata and errors. Never send credentials to an external viewer.
- `readPage(key, actions.version)` keeps a successful value during refresh and revalidates
  on grant renewal. Use `rememberActions()` to prevent concurrent conflicting submissions.
  Keep drafts above lazy items, keyed to the route and edited record. Renewal restarts
  reads, never writes. Propagate coroutine cancellation. A team change retires the owner.
- Use `session.copy("NativeChat key", args)` and
  `session.copy.text("ClientsInbox", "key", "name" to value)` with the exact iOS table
  and key. The build packages all Swift catalogues in all app languages. Keep feature
  strings out of components. For new words add a translated file to the feature's
  directory under `android/page-strings/<feature>.json` using the same locale map as
  `android/page-strings.json` and unique feature-prefixed keys.
- Compose screens use the shared components and gallery examples in
  `packages/mobile-ui/android`. The host supplies NessieTheme and system insets.
  The production module and the standalone device fixture compile the same screen files.
  Keep Expo imports in the host modules.
