# Android Compose pages

Font and display size changes belong to the current activity. Keep the route
and live draft while the system updates the view configuration. Retiring a
restored session ends its calls, including on a handoff to a hosted session.
Use the original send action to check an uncertain mailbox delivery. A
delivery-unknown response without an action ID still requires checking Sent
before starting another message.

When a read returns 401, keep it in the loading state while the existing renewal
request runs. Sensitive readers immediately withdraw the previous snapshot.
A new grant revision restarts the read. If no revision arrives within 12 seconds
and the same route is still active, offer retry. A 403 or 404 clears the snapshot
immediately. This handling never resubmits a write.

Inline Calendar and Mail editors defer direct-launch notifications until dismissal.
On return to the foreground, refresh Calendar and recheck Mail’s account directory and
visible list and thread, even if the change stream is still connected. Contacts refreshes every 15 seconds while visible and
idle. During credential renewal, keep the Calendar editor mounted and block saves until the
current account can read the event again. Drop the editor if that read confirms access loss.
Outbox polls while visible. Edits save themselves; an unsaved edit and the pending save identity stay per item and
viewer in the active team session. Retire those entries on loss of access, a team change or session retirement.

Mail opens a thread selected from the inbox within the same owner on phones and tablets.
Direct thread links still open their own route. From 540 dp of available content width,
the reader sits beside the thread list. Removing
a thread closes the reader and refreshes the list. Personal mailbox excerpts, project tickets,
Finance files and questions to team agents require confirmation before sharing.
Swipe actions and selection use the same mailbox and folder grouping. A live refresh
revalidates the current page. The cursor trail belongs to the route, outside the reader and the sensitive account snapshot.
Resizing or renewing a grant preserves it. New addresses and revoked account access reset it.
Hardware Back asks the presented Compose owner to dismiss its local reader before the shell
pops a route.

The Inbox editor holds notification navigation while restoring the selected note or reply.
Both native apps persist a UUID with the internal note before posting it. If local storage
fails, keep the draft and wait for a successful checkpoint before posting. The notes endpoint
accepts an optional `idempotencyKey` and checks current note permission before every attempt.
The original note is the receipt. A repeat must match the author, conversation and text.
Only the insert advances the conversation revision and reply fence. A new draft gets a new key.

Android renders native destinations inside the Expo shell with Kotlin and Jetpack Compose. Each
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
`session.emit("present-web")` only for an explicit Open in web action. Personal assistant email setup uses the
validated Triggers address, as on iOS. Only offer it for the current non-guest
participant with the Admin and Clients sections enabled. The active picker must
publish the Triggers choice for that room and thread. Page actions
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

## Launch and the hosted shell

The v2 capability in the shell selects Compose routes. Older installations keep
the v1 matcher. The bridge owns navigation history and validates each route
against the current document, team generation and owner. A route grant alone
does not hide the hosted page. A matching Compose frame must acknowledge it.
Opening a sheet keeps the matching parent mounted underneath it.

On a returning Android launch, show the local Channels menu first. If the cached surface
takes more than four seconds to draw, begin native session restoration once. Keep the
hosted document unmounted during that attempt. Loading its
small copy catalogue and reading the private launch cache require no network.
The cache contains labels and route references, never credentials or message
bodies. A tap is an intent to navigate. Resolve it against the current account,
team and live directory when the matching owner is visible. Either the tap or
the directory response can arrive first. Keep a mailbox choice on a failed
account read and offer Retry or Cancel. Only replace the private menu with a
complete directory. Resolve a selected tab by key against the live tab order.
After the splash fades, Kotlin can renew the last signed-in account using
the HttpOnly cookie for its slot. Use only the installed API origin and the
saved Admin origin. Commit any rotated cookie before allowing a document to
start. An ordinary refresh omits the slot from its body. Reject any explicit
change of slot, user, organisation or team. Only a server-issued session can
open the live directory and native destinations. Keep the bearer in memory.

On this path, resolve Channels, Clients and Dev dock actions in the native shell.
Check the actual address against the section and the renewed section policy.
Map Channels creation actions to the same destinations that Clients opens by
address. A creation sheet owns a child grant. Only the child takes input while
the parent stays mounted. Closing the matching child restores that parent.
Navigating elsewhere retires both grants. The menu watchdog stays paused during
cookie rotation, including while committing the response to the cookie store.
During direct startup the first Channels frame stops the mount watchdog for
that owner. Keep the cached menu interactive until the live directory or Retry
paints. Only then acknowledge a push. The directory has a 30-second read
deadline and can recover in Compose without starting Admin.
On a 401, refresh once for both current owners. Validate the account slot,
identity and section access again, keep the owner IDs and generation stable,
and advance the credential revision. Never replay a write automatically.
While a creation sheet is open, keep incoming pushes pending until dismissal.
On tablets, keep the section menu beside its detail and preserve the chosen
sidebar width. Opening a conversation's email trigger settings requires the
new owner's published section model as well as a painted destination.

First-time sign-in, account recovery, switching teams and hosted destinations
start Admin. If Compose cannot mount the menu or the refresh fails, let Admin
handle recovery. Bind a pending action to the same user, organisation and
team, and replay it only after the matching destination has painted. Never
reuse an earlier selection after Back or a tab change.

A slow hosted page can still acknowledge its first valid route after the
connection timeout. Dismiss recovery when that happens. A failed or replaced
document cannot dismiss recovery. Wait for a new load to start.

Start the Android page watchdog on the first grant. Keep the web route live
until Compose reports ready. Renewing credentials must not restart the timer.
Request notification permission after handoff and respect a previous refusal.
While a native sheet or inline editor is active, keep the latest notification
in the shell. Do not inject it, replay it or advertise it on document startup.
Apply this rule to both returning launches and hosted sessions. A revalidation
that hides a sensitive reader must not release a retained edit.

Use the private draft store to record uncertain writes before sending. Scope
each receipt to the origin, account, organisation, team and destination. Restore
the frozen payload or look up the server action before creating a new request.
Use the existing microphone and segment queue for dictation in chat and Mail.
A ready, enabled local recognizer needs no network. With local dictation turned
off, check the selected team’s voice capability. If local setup is incomplete,
explain where audio goes and require the person to choose the team service.
Request microphone permission from the owning composer before starting capture.
Wait for the same page to resume and its window to regain focus. Do not treat the
permission activity as an interruption of an active recording. Offer the app’s
settings after denial. Stop and report an interruption on recorder failure,
a change of input device or system silencing. Quiet speech is a valid recording.
Bind each segment to its recording and page owner. Only insert a complete
transcript into the originating draft. Never send the draft automatically.

Only edit an existing Gmail draft when the live provider marks it editable and
every attachment has a stable fingerprint. Otherwise point to Gmail. Keep an
unconfirmed draft update distinct from an unconfirmed delivery. Before a Gmail
replacement, checkpoint its action ID. Reconcile failures before editing again.
A discarded action ends the draft and offers a new email. If Gmail content
is missing (404 or 502 PROVIDER_FAILED), first verify the scoped action. A
provider error alone never establishes discard or permits editing.

Display email and campaign bodies in the page's native text flow. Treat markup
as inert input. Only an explicit per-message decision enables remote images.
Preview links stay inactive. Use the dialler for phone numbers in mail.

Keep the eight most recent ordinary room IDs per signed-in team. Resolve their
names and access through the live directory. Customer details and Finance need
new authorised reads after the page resumes, even on the same credential.
Assigning an address reuses the team record editor. Keep the creation receipt
separate from the assignment request so retrying cannot create a second record.
For an agent's mail proposal, accept the current `/channels/inbox/mail/` and
older `/mail/` links. Match the exact path and resolved edit action to the requested
card, account, folder and thread before applying any fields. Load the signature
choice from the team catalogue. Keep the message override separate from the
team choice and mailbox default.
For Mail, check the action ID, provider and connection before accepting its
status. A confirmed undo releases the receipt and rotates the request keys.
For Dev steering, use the admitted link and the original client action ID
for both the T3 operation and the silent notice in each launching thread.
Preserve editable mail and provider creation keys in that same scoped store.
Serialize edits with send receipts so late edits cannot replace a queued send.
For Outbox, compare all message fields on the new revision before reporting
a conflict. Keep later typing when the fetched message matches the submitted
version. Only a different remote edit needs a choice between drafts.

Meeting creation has no server receipt lookup. Send the request body once.
If the response is inconclusive, keep the editor open and check the organiser’s
calendar before allowing another submission. A calendar read can lag delivery.

Only acknowledge a message when its Compose owner is presented, the activity
is resumed and the window has focus. Opening More, the team picker or a sheet
suspends automatic receipts. Discard the Clients transcript and pagination on
loss of access. A transient read failure can retain the previous page.

The composer checks for the credential formats in the shared secret scanner before
saving draft text or sending a message. Hold a detected value in memory. Offer
Personal by default and only offer project scope to an authorised administrator
in an ordinary project room. Only the vault receives the original value. Run
the masked draft through the usual length and audience checks before delivery.
Keep the same ten-file and 25 MiB per-file limits as SwiftUI.

Resolve an external CRM workspace key only when it belongs to the selected
team's current CRM authority and provider. Open the record with the Nessie
team ID. On a person's record, changing newsletter consent and undoing an
address suppression are separate actions. Confirming consent needs a source.

The single-room endpoint determines room access. Read personal assistant
presences from the matching channel directory entry. An explicit assistant
mention carries both the agent ID and the principal user ID. Resolve typed
person mentions before checking the audience and refuse ambiguous names.

## Room and team access

For a named thread, send the room ID as `channelId` to
`GET /api/v1/tasks/threads/:threadId/ticket-work` before opening the transcript,
marking it read or enabling replies. The server applies the room constraint to the
same lookup as the team and viewer checks. A readable thread in a different room
returns 404. Only a successful null result denotes an ordinary thread. Keep the
write gate independent of the optional agent conversation metadata.

The viewer's team standing comes from `/api/auth/me`. Guests can start a room
in a project they can use and talk to agents there. Their menu omits project
creation and shared rooms. Computer, browser and research actions require the
corresponding work tools. Badge other guests from the team's people directory.

On a tablet, keep the hosted section menu active beside the native detail. Remove
the hosted detail when Compose confirms the current history entry has painted.
Sheets still suspend the menu until all covering layers have closed.

## Android verification

The small APK under `mobile/test/android-pages/device` runs production Compose
screens against local responses. It cannot verify the Expo or WebView handoff.
Use `mobile/test/android-pages/build-emulator.mjs` in a clean Builderella capture
with the pinned Kelpie checkout to test that handoff. This build uses a bundled
JS runtime, a test signing key and a loopback Admin origin. Never distribute it.

For a local test account, run `mobile/test/tablet-native/server.mjs` with
`TABLET_NATIVE_ADMIN_DIST` set to the checked Admin bundle, `CLIENTS_NATIVE_FIXTURE=1`
and `ANDROID_CHANNELS_FIXTURE=1`. Reverse emulator port 6517 to the same host port.
Set `ANDROID_DOCUMENT_DELAY_MS` on a clean emulator install to delay document navigation.
In this mode the site declines service worker registration so the next launch still
fetches the delayed document. Omit the variable to exercise the normal cache.
Set `ANDROID_TICKET_GATE=denied` to verify read-only rooms and replies even when
the agent conversation endpoint returns 404. These switches only affect the
loopback fixture. Verify launch and authenticated navigation separately.

Newsletter Text blocks use the shared native rich text editor. The Android
paragraph adapter reads the same safe runs as the mail reader and exports a
restricted set of paragraph, list, link and inline tags. It never imports
clipboard markup. Outreach and Mail continue to use the Markdown format.

Keep a pending create-and-assign receipt above the customer visibility gate.
Reauthorize the conversation, address and CRM authority before offering the
original assignment again. Never reconstruct its preconditions from a later
contact revision. Mail Finance actions must identify the selected message
and attachment and never switch files when the reader refreshes.

## Directory pictures

On the avatar request worker, draw SVG portraits into a 160 px bitmap with
AndroidSVG. Leave external file resolution disabled. Uploaded photos keep
their original format. Keep portrait bytes scoped to
the live grant and out of the launch cache. The directory can open while
artwork loads. Use the same assistant privacy rule as the transcript.

## Newsletter drafts

Keep a single writer on the campaign editor. Wait 800 ms after input before
saving. Retain the returned body revision even if the metadata write fails.
Send only changed metadata fields and preserve edits made during a write.
On a failed save, wait for an explicit retry. Both Back controls must offer
to save or discard unsaved changes, and a queued notification waits for the
writer. Never release an old write into a new owner or grant. Done drains edits
made during a save before returning. A confirmed reload replaces the body,
metadata, undo history and base revision together after a successful read.
Keep local edits if the read fails or the person keeps typing.
