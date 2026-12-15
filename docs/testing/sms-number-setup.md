# SMS number setup and incoming messages

The Add number wizard uses the team already selected in Nessie. After payment,
Nessie assigns the number to that team and configures incoming routing. The
number detail has one incoming destination control: **Clients inbox** first,
then eligible agents in the selected team. Clients uses the navigation's
`CommsIcon`; agents use `AgentAvatar` and the shared identity tile. An agent
selection uses the existing selected-team responder writer and explicit prepaid
consent, in automatic reply mode. Choosing Clients inbox removes that responder.
The same control is reused in the team's number detail. A member reads the
current destination without querying manager-only candidates.
The chooser becomes available after incoming routing is configured, so a
destination edit cannot invalidate an unfinished provisioning operation.

There are no customer-facing provider service IDs, smart-encoding controls,
queue-validity controls, registration jargon, country-permission controls or
second team choice. The number is displayed once when it has no separate name.
Renaming is an optional edit dialog. Conversations and replies use Clients'
existing inbox and the existing agent conversation/wake and SMS reply pipeline.

International texts are handled by support: the number detail links to
`support@nessie.works`. Support verifies the exact account's Twilio geo permission
and sender/destination requirements, updates the operator evidence in both API
and worker, and enables the exact country's narrower number permission through
`POST /api/sms/numbers/:id/destinations`, with fresh organisation authority and
revision. Changing Twilio alone does not enable sending in Nessie. This API is
an operator operation; it has no customer settings tab. No blanket entitlement
is inferred from a price, incoming message or account country.
Nessie's recovery sweep refreshes sender readiness from current provider and
operator evidence. It initializes the number's own country only when that route
is independently verified and there is no earlier explicit destination decision.
Support's deliberate disables survive recovery; revoked sender readiness fences
pending replies and makes the endpoint read-only.

Creating the selected team's inbox grants the allocator its initial manager role,
as other connected channels do. Opening an older SMS account can repair this
specific omitted grant through fresh human organisation/team authority. Only
the original allocator is eligible; an explicit role change or revocation is
preserved, and the worker cannot create this human grant. The account's New text
message action remains visible while sending is unavailable and uses that
account as the sender when available, including an empty inbox.

Clients uses one New message form for SMS and shared email. An account filter
fixes its sender; the full inbox offers the caller's sendable accounts. Email
asks for recipient, subject and words, and reuses the existing attachment upload
and FileService admission. Drafts and send keys stay scoped to the team/account.
First emails use the same claimed SMTP action, membership/grant checks and
uncertain-delivery recovery as replies. An incoming RFC reply binds to that
original outgoing stream rather than creating a second conversation.

## Automatic recovery

Twilio's IE1 region change can take up to five minutes to propagate. Error 21669
must not strand the already created service. The worker scans admitted routing
operations every thirty seconds and resumes the same proven service/membership.
An operation still dispatching is eligible only after five minutes. Machine
completion rereads the original operation, account, number revision, status and
single allocation at every authority check. It cannot allocate another team,
change an unrequested setting, create another service or send a text. A later
edit, reallocation or release invalidates that completion authority. Human API
mutations retain their existing fresh UOA authority checks.

A newly provisioned number may return `sms_url: null` and `sms_method: null`.
These mean unconfigured routing and are accepted so recovery can configure it.
The UI displays setup progress; provider setup continues without a browser.

The worker also catches up account-owned inbound history for allocated numbers.
It uses a durable cursor, a one-minute overlap, exact-number regional Message
API reads and bounded pagination. Provider account, destination and timestamp
are checked before using the same historical allocation attribution, receipt
deduplication and queue as signed webhooks. An incomplete read never advances
the cursor. MMS metadata is recovered through the fixed provider media resource.
Recovered history has no UOA sender admission. Its receipts are deduplicated and
retained for reconciliation, but processing withholds the content from Clients
and never wakes an agent. Live verified webhooks retain the normal wake path.

After receipt processing commits, the worker publishes a content-free,
idempotent `comms.updated` event for an admitted message, scoped to the allocation's team. Clients uses
the tab's existing authenticated activity socket to invalidate inbox, reader and
count queries immediately. A publication failure retries the receipt job without
reimporting the message. Reconnection refreshes the same queries; ordinary
polling remains a recovery mechanism.

## Focused verification

Use an exclusive migrated `DATABASE_URL` with `TZ=UTC`:

```sh
pnpm exec turbo run test:sms --filter=@nessie/team-admin --concurrency=1
pnpm exec turbo run test --filter=@nessie/schemas --concurrency=1
```

The SMS gate verifies null-method recovery, exact-service reuse, revision fences,
Ahoj catch-up, receipt/message dedupe, no stale automatic reply, foreign-account
refusal and content-free team publication. Schema tests reject message content
in the realtime event.
It also verifies support-evidence activation, independent destination proof,
preservation of an explicit disable and reply fencing on readiness revocation.

Start the existing `dev:sms-review` fixture on this worktree's free resolved
ports, then run locally and headless:

```sh
pnpm --filter @nessie/admin test:e2e:clients-sms --number-setup-only
```

It covers selected-team acquisition without a second choice, incoming destination
icons/order, agent and inbox selection persistence, absence of provider controls,
support links, phone/desktop layout, payment recovery and an Ahoj inbox redraw
within two seconds of a socket event. These are synthetic provider/payment
fixtures, separate from live purchase, inbound delivery and paid sending proof.
