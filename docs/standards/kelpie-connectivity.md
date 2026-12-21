# Personal Kelpie connectivity

Kelpie connects directly from its native app to Nessie with outbound WSS at
`/api/kelpie/connect`. Production uses `wss://api.nessie.works/api/kelpie/connect`.
No executor daemon, LAN discovery, enrollment code or per-team pairing is involved.
The account's browser installations are personal: their directory is keyed by
verified UOA issuer and subject across teams. No human profile fields are stored.
The owning surface is Connected accounts → Browsers. Its personal Kelpie list shows
the device name, platform, availability and local text-model readiness. The globe
control in the conversation composer opens the same list as a device picker, with
current conversation activity and Stop. The account home lists recent work in the
selected team; neither surface exposes another person's devices or work.
Failed Stop, allow or disconnect actions use the shared localized mutation-error
surface; a failed action is distinguished from an unavailable device inventory.

Choosing a device attaches `kelpieDeviceId` as structured message context without
rewriting the person's words. The durable send attempt preserves that exact choice
on retry. Changing conversations discards the selection. A chosen unavailable device
is reported rather than silently replaced. Disconnect revokes new work and stops
existing work; Stop does not undo actions already performed on a page.
An explicitly disconnected installation stays blocked across fresh native hellos.
Its owner can choose Allow connection in the same list; this fences the old socket
and leaves the browser offline until a new verified hello restores presence. Previously
cancelled work remains cancelled, including work revoked and reallowed between sweeps.
Job reads and Stop also require the exact local requester reference, in addition to
the verified account owner and selected team. A delayed native terminal for an
already cancelled/expired job reconciles the cancellation receipt without changing
its stored outcome, so a completed native action cannot cause endless cancel replay.
The persisted cancellation request also wins over a late successful receipt before
the sweep runs. Reallowing an offline installation does not clear that request;
housekeeping resolves the waiter with a cancelled outcome and no successful page
result. Cancellation never claims to undo external effects already performed.

`GET /api/v1/integrations/kelpie/jobs?threadId=<uuid>` lists at most20 recent summaries for the
requester in the selected team, additionally gated by current run disclosure.
Summaries contain status, operation, device/thread references and timestamps, without
decrypted page content, results or credentials. The optional thread filter is explicit.

New browser jobs use transport operation `control` with encrypted input
`{request:<canonical browser-control v1 request>}`. The shared
`BrowserControlRequestSchema` is authoritative for methods and arguments; Nessie does
not translate selectors or maintain another reference registry. Native hello advertises
`browser.control.v1` only when its persistent canonical gateway is bound. The older
`browser.control` capability never implies v1; legacy operation frames remain only for
persisted jobs during migration. Page extraction stays a separate `extract` addon.

The request envelope is sent unchanged. Outer `tabId` and `tabVersion` are separate
document pins. `capabilities`, `documentation`, `tabs.list` and `tabs.new` require null
pins; every other method requires a pinned tab, and a request tab id must match the
outer id. Native receipts keep the canonical envelope and return transport pins in
`{response,tab?,tabs?}`; list entries use `{tabId,tabVersion}` while the canonical
`tabs.list` value remains intact. Screenshot results (PNG, or JPEG when a capture must
shrink to fit the result budget) enter FileService once and persist an attachment
reference with the job; repeated reads reuse that reference. A capture that cannot fit
ends as a failed job (`RESULT_TOO_LARGE`, or a `SCREENSHOT_TOO_LARGE` control failure)
that the model reads as an ordinary failed tool result. Raw pixels
do not enter model text or checkpoints. `page.extract` continues to accept a bounded
question and output limit. Validation errors do not echo arguments.

Local headless UI verification is `pnpm --filter @nessie/admin test:e2e:kelpie`, using
the worktree's resolved ports. It covers home, picker, disabled unavailable devices,
selection, Stop, loading, empty and failure states at1280/390, plus the production
composer doorway, Escape, selected-device context and unchanged message text;
no browser suite runs in CI.

## Authentication and revocation

Enable the gateway with `KELPIE_CONNECT_RESOURCE` set to the exact HTTPS resource
URL, normally `https://api.nessie.works/api/kelpie/connect`. Its hostname must match
`UOA_DOMAIN`; the ordinary UOA delegation settings and domain credential are needed.
An absent resource disables the native connection route. Kelpie requests a
120-second `kelpie.connect` ticket from UOA's `/oauth/kelpie/connect`, then sends it
only inside the first `hello` frame. Query credentials and binary frames are refused.

Nessie calls UOA's `/embedded/kelpie/connect/validate` with its product domain credential.
Its query contains only `domain`; this OAuth route strictly rejects the organisation
API's `config_url` discovery parameter. The shared signed transport omits that parameter
explicitly for Kelpie validation while retaining it for ordinary organisation reads.
UOA validates signature, audience, app, account epoch and active standing; Nessie pins
the returned issuer and audience, plus the explicit native Kelpie app id or embedded source domain. Credentials never appear in URLs,
logs or durable jobs. The native client refreshes before expiry with an `auth` frame.
The gateway revalidates within 30 seconds and before dispatch; any invalid ticket,
expiry, unavailable authority, changed identity or heartbeat timeout closes the socket.
Each command revalidates after its awaited team/source check, immediately before
sending; a batch cannot reuse authority from before a slow lookup. Ticket expiry
also closes the transport independently of the serialized dispatch queue.
Explicit device revocation persists and cannot be undone by reconnecting that installation.

## Wire contract and durable attempts

`packages/schemas/src/kelpie.ts` owns protocol 1. The first frame identifies a stable
installation UUID, label, native platform, capabilities, lifecycle and model readiness.
`welcome` returns a server-created device id and connection generation. Every later
frame carries that generation. A newer connection atomically fences the old one in
Postgres; stale receipts and heartbeats cannot mutate the active connection.

Commands carry job id, attempt id, command sequence, deadline, operation, tab id and
document version. All page operations require the exact tab and document version.
For canonical control, `capabilities`, `documentation`, `tabs.list` and `tabs.new`
require null tab/document pins; all other methods require the pinned tab and matching
request tab id. Legacy `tabs` and `open` retain their null-pin behavior while persisted
jobs drain. Native actions must refuse a changed document rather than silently retarget
the current page.
Event sequence numbers increase independently from command sequence numbers.
Accepted/progress/terminal events receive acknowledgements for their exact event
sequence. Native clients persist the terminal event until its own acknowledgement;
an accepted-event acknowledgement never removes a later terminal result.

Reconnect replays the same durable job/attempt. The native client deduplicates the
attempt and replays its saved receipt with the new generation. A crashed mutation
whose effect is unknown ends as a failure; it is never blindly repeated. Cancellation,
native pause/sign-out, stale document, unavailable local model and expired deadlines
are explicit outcomes. Frames are limited to 1 MiB, JSON input/output to 768 KiB,
active jobs to 32 per installation and the directory to 100 installations per account.

## Team and requester isolation

Only an authenticated user's own UOA reference can list or revoke their directory.
Each agent job persists requester, selected team, organisation, agent, thread, run,
tool call and exact tab/document reference before delivery. Admission and every
dispatch resolve fresh UOA standing in the selected team and the current agent tool
grant. A missing identity, changed source entitlement or unavailable authority fails
closed. Job reads additionally require the same owner and selected team plus the
run's channel and provenance entitlement. Organisation administrators receive no
access to another person's installations or job output.

Admission and explicit waits use the canonical channel-in-team predicate. Private
agent and Personal Assistant homes belong to their project's owning team; their
hidden system-team foreign key is never the selected team's authority.

This is a personal-browser product boundary. It does not widen the existing team
cloud browser or executor permissions. Sharing and scheduled grants are separate
work. Cloud-browser grants govern the cloud verbs; Kelpie defaults to available on
a live request and respects explicit per-Kelpie-tool denial at every admission.
Automatic connection grants neither sharing nor scheduled work. Raw browser input, extraction output,
errors and screenshots are encrypted with the purpose-bound `kelpie.job` key-ring
domain and included in the existing at-rest rotation inventory.
Tool input summaries withhold typed page values structurally and retain only their
character count; a selector or value's wording never decides whether it is sensitive.

Canonical snapshots use the shared bounded page structure and observed refs.
Screenshots use the existing accounted attachment and tool-image path; durable jobs
retain only the attachment reference after first presentation. The attachment
identity is stored in the FileService admission transaction with its organization
and tool call, and a separate run grant binds it to the presenting run. After
owner, team, agent, thread and requester checks, a resumed read adds a grant for
that continuation run so the tool image renderer can load the same attachment.
Each grant follows that run's selected-team disclosure and entitlement rules. The
screenshot cannot be republished as a profile or organization asset. Deleting a
run cascades only its grant; if no readable grant remains, the permanent image
marker keeps the retained attachment inaccessible even to its uploader.

The conversation composer may send an exact `kelpieDeviceId`. The message route
checks that installation against the caller's current UOA account, stamps it in
person-authored message metadata and refuses a retry with a different selection.
The worker reads only the triggering requester's message and keeps that choice
through continuations. Model-selected device arguments cannot replace it. Without
an explicit choice, research prefers a ready Kelpie and retains its device through
the continuation chain; offline or paused devices never cause a silent switch.

## Completion and recovery

The service saves server-authored `{actorContext, interactive, messageId}` with every
intent. `waitForResult` reserves the waiting run before dispatch. The worker parks
its checkpoint with reason `kelpie_result`, and `registerKelpieWaiter` locks the job
and checks any result that arrived before parking. A later explicit wait may bind a
new run only in the same agent, thread, requester and selected team.

Terminal receipts and the injected `resumeKelpieJobInTransaction` hook share one
transaction. That hook uses the existing checkpoint resume core and queue; there is
an authoritative database-clock deadline check in the receipt write. A late native
completion expires the job and acknowledges the receipt without saving its output,
even before the next sweep; native clock drift cannot extend the deadline. There is
no second scheduler. A bounded housekeeping pass settles cancelled/expired jobs and
revisits terminal, unresumed parked waiters. Postgres is authoritative across API and
worker replicas; process memory contains only live sockets and short-lived credentials.
The sweep selects persisted stop requests even after reconnection is allowed. Recovery
claims commit a durable attempt timestamp before invoking the resume hook, selecting
the oldest attempt with row locking and `SKIP LOCKED`. Denied or unavailable older
waiters therefore rotate behind newer completions rather than starving them.

Focused verification uses the `test:kelpie` Turbo task with an exported dedicated
`DATABASE_URL` for `@nessie/schemas`, `@nessie/runtime`, `@nessie/api` and
`@nessie/worker`, plus `test:ticket-publication` for `@nessie/dashboard`. The combined
schema, catalogue, screenshot-reference, transport, ticket and database suites cover
canonical request validation, explicit capability negotiation, account and run-image
scoping, first-frame auth, stale generations, owner/team isolation, idempotent
reconnect and waiter races.
The same focused gate includes the complete browser-policy/live-requester catalogue
and at-rest rotation fixtures. Dispatch revocation uses a real loopback WebSocket
so the production unref'ed poller remains exercised until the transport closes.
Relevant browser UI verification runs locally and headless, outside CI.

Kelpie wake preparation uses the saved actor and immutable waiting-run authorization origin through
the application-owned human admission factory, before receipt or housekeeping transactions. The
returned hook consumes that same original custody under the wake locks. Missing legacy proof,
expiry, withdrawal or an authority outage leaves the terminal receipt and waiting run intact;
housekeeping prepares the same source again after recovery. Neither a new login nor another account
supplies replacement authority.

## Embedded native hosts

The complete SDK is pinned at vendor/kelpie. POST /api/v1/integrations/kelpie/session derives an
original-proof-bound, short-lived UOA access grant for the containing native host.
Only the scoped access grant enters native memory; Nessie retains encrypted refresh
and assurance custody. Account grants and gateway tickets have distinct signed
classes and audiences. The combined UOA validator keeps the standalone native
profile/consent checks and independently verifies the embedded source.

Deploy the UOA contract before the Nessie consumer. Native window/scene adapters,
entry-point ownership, per-person storage and the integration acceptance flows are
tracked in [embedded Kelpie](../plans/2026-11-08-embedded-kelpie.md). The API adapter
does not by itself establish a reachable native browser. Its focused test is part
of the existing API test:kelpie Turbo gate with DATABASE_URL exported.

## Presenting Nessie Browser from a conversation

`kelpie_browsers` lists the requesting person's computers by name, platform and
availability. Signing into Nessie on macOS or Windows starts a hidden, account-scoped
browser session. An embedded UOA gateway ticket allows the running app to advertise
`browser.present.v1` and `standby`. A standby browser accepts only the command
to show its window. Closing that window retains the tabs and returns it to standby.
Pause prevents remote opening. Quitting the app takes the installation offline.

A person can open Browser in the desktop app or ask their agent to open it.
The window uses the containing app's UnlikeOtherAI account. While UOA verifies
its scoped grant, the account control can show the person's name from Nessie.
The label stays on the computer and grants no access. Signing out in the window
signs out of Nessie. Standalone Kelpie owns its own sign-in.

A live request uses the worker's browser resolver. The model interprets a
named target or explicit cloud request. Ordinary browsing omits the device ID.
Discovery, presentation, control and the paid open check share this order.

1. Honour an explicit picker choice or requested device and keep work on its
   original browser across continuations. An unavailable choice stays unavailable.
2. Use the embedded sending app. First messages, suggestions and replies carry
   the document ID. Desktop sends also carry the installation UUID when known.
   Compare UUIDs in canonical form, including messages from older Mac clients.
3. From web or when the sending app cannot present, use a signed-in desktop
   for this account, ready before standby, then stable device ID. The window
   can appear on another computer. Sign-in is sufficient for this connection.
   Standalone installations and other phones are never automatic candidates.
4. If this run can already use the local apps on the person's private Nessie
   Computer, check its fresh browser report and both reviewed operations.
   Keep the existing machine permissions and dispatch checks.
5. Use paid cloud browsing when requested or when no personal target is
   available and cloud access is granted. A web-only user needs no setup.

For separate public research, the model can open a new tab on a second
embedded desktop using `independent`. A picker selection disables this option.
Only opening and observing that tab is allowed. The earliest device remains
the primary for sign-ins, forms and other actions. The model asks when a
named target is ambiguous. It never moves an uncertain action to another device.

`kelpie_browsers` with `action: open` and an optional `deviceId` sends a
30-second presentation job to the selected installation. This uses the existing
gateway, team authorization, live-turn policy and durable receipt. The host
shows its window and publishes ready status before the worker continues with
page actions on that device. An unavailable named computer returns an error.
The hosted browser remains available for cloud requests and untargeted requests
with no local browser.

Phones and clients still connecting use the random document identifier to open the browser
in the sending conversation. Both identifiers are routing references.
The server persists only product references on `kelpie_presentations`, owned by
the durable tool call. The worker reserves that row before presenting and reuses it
when recording the result. Provider call references are opaque strings.
GET `/api/v1/integrations/kelpie/presentations` reads pending requests
for the current requester/team/conversation/document; POST to its request ID
acknowledges failure or a matching ready installation. Run cancellation, pause,
expiry, tool denial, team or document replacement refuse stale work. The
separate native presentation descriptor preserves older accepted clients.
