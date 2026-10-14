# A connected mailbox is somebody else's store

Private PA sender-scoped automatic replies use the existing Email received trigger and its owner
permission review; see [email trigger replies](email-trigger-replies.md). Ordinary send approval and
Clients responder authority remain separate.

Authoritative standard, in the shape [`AGENTS.md`](../../AGENTS.md) points to:
`AGENTS.md` carries the one-line invariant and links here; **this file is the
rule**. Its companion is [`agent-email.md`](agent-email.md) â€” the *hosted*
mailbox, where Nessie is the mail store. This one is the opposite case.

- **A connected mailbox is somebody else's store, and reaching it takes two
  decisions, not one.** SMTP/IMAP connections (agent email Model A) let an agent
  work in a mailbox that already exists â€” a person's own, or a team's shared
  `support@`. Ordinary connected-mail reads run live with no message copy,
  which is the difference from a hosted mailbox. A team mailbox explicitly
  enrolled into Clients has a bounded, team-entitled operational history; a
  personal mailbox cannot be enrolled. The properties that carry it:
  **an access row per `(connection, agent)`**, because `Agent.toolPolicy` is
  keyed by tool id and cannot name a resource â€” a bare tool grant would silently
  widen to every mailbox connected afterwards; **the effective user for a
  personal mailbox**, so a shared agent cannot read your inbox by being
  mentioned in a public channel, while a team mailbox is shared by construction
  and the access row is the whole decision; **ambiguity is refused, never
  guessed**, since sending from the wrong address cannot be taken back; and
  **every send is approved and pinned** to the personal owner or the shared
  mailbox's installer, live-checked, with any source the recipient cannot reach
  named on the request. Standing send grants are deliberately absent: a grant is
  the mailbox owner's to give about their own account, and a shared mailbox has
  no such owner. The reads feed the disclosure sink with the connection's scope
  in the same call that puts mail in the window â€” user scope for a personal
  mailbox, team for a shared one â€” so an agent answering out of your mailbox
  produces a reply only you can see. On the wire: TLS is mandatory (a server
  that omits STARTTLS is a downgrade, not a fallback), the host is re-resolved
  and re-vetted through the shared `resolveVettedAddresses` on **every** dial and
  the socket opens to that literal address with SNI and certificate checked
  against the *configured hostname*, and every caller-supplied value â€” folder
  name, search term, credential â€” is a counted IMAP literal, so injection is
  structurally impossible rather than a validation somebody must remember.
  The as-built detail is below; the plan is
  `docs/plans/2026-09-02-agent-email.md` Â§2.2â€“2.3 and the guide is
  `docs/connected-mailboxes.md`.

Plan and as-built deltas:
[`docs/plans/2026-09-02-agent-email.md`](../plans/2026-09-02-agent-email.md)
Â§2.2â€“2.3. Operator and user guide:
[`docs/connected-mailboxes.md`](../connected-mailboxes.md).

## As built

### A private owner's Personal Assistant grant

The existing account page's **Agents with access** includes the organisation's
system Personal Assistant only for the private mailbox's owner. That row starts
disallowed and changes the same per-mailbox access table as ordinary agent grants.
Only a system-managed `personal_assistant` with `act_as_requesting_user`
delegation is eligible. Other system agents, another person's owned assistant
and shared-team mailboxes are excluded. Discovery requires the current effective
user to own the private connection and to have issued that exact access row;
the resulting read basis is that person's private scope. A stale grant issued
by another person cannot make the assistant's row allowed or grant runtime access.
The account’s **Used in** names that eligible assistant after the grant.
Grant writes lock the mailbox row and reread its owner, serializing with ownership
transfer. The assistant's intrinsic builtins remain a separate decision, and
ordinary `mailbox_send` still needs approval.

Worker capability guidance uses the same explicit-grant selector and disclosure
basis as mail tools. An entitled private mailbox with `teamId: null` counts as
native mail access only for its current effective owner; shared mailbox access
counts only in the selected team. A narrowed tool catalogue never inspects
mailbox grants it cannot use.

### Shared mailbox enrollment in Clients

Whole-mailbox No action means no generic mailbox-reader wake. An activated
Clients channel retains its own explicit Drafts for approval or Replies
automatically choice for ordinary Inbox intake, including accounts with absent
settings or a legacy root Inherit. No mailbox-policy backfill or new grant is
needed: the canonical Clients role remains its sole authority. Selecting an
incoming mailbox agent gives that receipt to its dedicated reader trigger and
suppresses the duplicate Clients responder wake; removing that reader leaves the
configured Clients Inbox behavior in place. Sent and other excluded folders do
not become automatic customer intake. Account Folder actions shows the current
Clients responder and links directly to the existing channel details where a
manager changes or removes that reply behavior.

The mailbox's agent activity is reached from its Clients conversation. Activity
rooms inherit the endpoint's live selected-team audience, without joining or
copying team membership into channel membership. They do not appear in the
ordinary Channels list. The channel, history, conversation and realtime reads
share `resolveCommsActivityRoomAccess`; endpoint responders and managers may
steer the agent, while other live team members may read its activity. The
`test:clients-email` gate covers this access and its revocation. With an isolated
migrated `DATABASE_URL`, run `pnpm --filter @nessie/admin test:e2e:clients-activity`
locally and headless to walk the Clients activity link, reload, and room history
at desktop and phone widths through the real API. Screenshots live outside the
checkout under `~/.nessie/testing/clients-activity/screenshots` (or `COMMS_SHOTS_DIR`).

The account's **Open agent activity** doorway opens its retained work history,
paged on the server within that admitted endpoint's room. Newest-created work
comes first, with an id tie-breaker. The table lists threads with a retained
non-deleted agent/human update; a system-role kickoff is internal input, never
a customer-facing update. Kickoff-only threads remain intact and readable by
exact link, with a truthful read-only empty state. Selecting a row opens the same read-only workspace at
`/comms/accounts/:id/activity/threads/:threadId`; Back restores the history
page, and older `?thread=` links resolve to that exact thread. No channel
membership, project or ordinary channel discovery grants this read. See the
[Activity history evaluation](../testing/clients-activity-history.md).

An enrolled email channel offers the existing **Agents** control in
**Clients → Channels → channel details**. A manager can give an eligible
same-team shared agent **On request** or **Draft**. One agent may be the responder.
Legacy `auto` records are displayed as Draft and confer no standing send permission. Email sending
still requires the separate channel activation and an active shared mailbox.
The manager's agent-list DTO carries question settings for every provider.
For example, a Meta role with default tool policy serializes `questionChannelId: null`,
`questionChannels: []` and `questionToolPolicy: "default"`. Eligible channel
choices are provided only for email; an unavailable saved target retains its ID.
An email endpoint without an authorizable shared mailbox cannot gain an agent
role from its endpoint manager grant alone: the role mutation answers
`404 NOT_FOUND`. A disconnected Meta channel the caller still manages retains
`409 AGENT_ACCESS_UNAVAILABLE`. The manager-only role HTTP contract is included
in `DATABASE_URL=… pnpm exec turbo run test:mail-product --filter=@nessie/api`.

The agent acts as itself, with no effective human identity: its delegation
requires the granting manager and named monitor's current team entitlement.
`clients_reply` uses the existing customer-wake, disclosure and reply-limit
approval gate. On an enrolled connection, ordinary `mailbox_send` and the
ordinary `/mail` composer cannot send: only Clients replies carry the durable
stream claim and sender fence. A separately selected incoming-mail agent can
keep **Helps when asked** access alongside the existing responder. PA and
Agent Designer use `email_account_clients_access` with the shared mailbox ID
to read enrollment, current roles, eligible agents and the canonical Clients
doorway. With `agentId`, explicit `mode: on_request` or `draft` mirrors
On request or Draft; `mode: null`
removes that named agent. Read output includes the selected agent's current role.
There is one primary responder: requesting another returns the existing
`RESPONDER_EXISTS` refusal and changes nobody. Changing a primary requires its
exact agent ID and an explicit separate role decision; the tool never silently
replaces another agent. Legacy `allowed: true` still grants only Helps when asked,
and `allowed: false` removes only a helper, refusing any responder change; these
arguments cannot be combined with `mode`. The same endpoint writer rechecks the
manager, active same-team mailbox, live selected-team entitlement, eligible
same-team shared agent and endpoint fence. UOA authority is fetched before locks
and its request subject/epoch/team proof is revalidated under the existing lock;
local-only installations re-read local membership. A live PA or Designer
requester is required. The tool does not enroll or activate a Clients account.
`email_account_actions_read` returns this tool and the Clients
doorway for enrolled accounts. Give the incoming agent
`clients_list`, `clients_read`, and `clients_reply`; mailbox access alone does
not grant customer reply authority. It finds the customer conversation through
Clients and uses the signed receipt from `clients_read`. Its generic incoming
wake is not a customer reply wake, so `clients_reply` requires human approval;
project-channel material also crosses the existing disclosure approval gate.
For customer intake through Clients, Inbox must resolve to No action
in Incoming mail actions: choose Inbox No action, or Inbox Inherit with Whole
mailbox No action. A selected incoming reader takes that arrival and suppresses
the Clients wake. A named reply role does not override that incoming reader.
Role read/set returns saved root, Inbox and
effective Inbox action. A PA or Designer must inspect the routing and obtain the
person's explicit choice through the existing incoming-action control; changing
a role never rewrites routing, clears another folder or replaces another agent.
Ordinary Clients email requires human Send, including legacy `auto` rows.
Only a human's intentional Share answer on a trusted customer question can
authorize its exact fresh customer reply without another Send. Its durable
kickoff binding cannot be borrowed by ticket, generic mail, ordinary card or
other project runs. New private/project sources still require disclosure
review, and current account, role, target, receipt fences and reply limits apply.
The regression follows this selected helper's actual incoming trigger, builtin
read/reply dispatch, exact consumed approval and one SMTP send on replay while
preserving the existing responder.
`clients_read` emits a versioned reply receipt with separated public UUIDs and
revision fences, so the shared credential scanner preserves it in model context
and durable evidence. Previously issued receipts remain valid across an approval
wait or crash recovery; every reply still rechecks current channel authority and
conversation state. The focused email regression goes through builtin dispatch
and repeated evidence redaction before using the receipt, including a persisted
read and the exact consumed human approval before SMTP.

A new eligible incoming message and its Clients responder wake commit in one
transaction. Eligibility uses the provider's IMAP `INTERNALDATE`, never the
sender-controlled RFC Date, and begins after enrollment, sender activation
and the responder grant. Explicit history import, duplicate messages, the
mailbox's own outgoing mail and structural automatic/bulk/delivery-status
messages cannot wake the responder. Automatic replies carry
`Auto-Submitted: auto-replied`; suppressed incoming messages remain visible
and require no automatic reply. A forwarded copy also requires no reply when
its To/Cc names another enrolled email channel of the same responder in the
same team, and this receiving channel is absent from To/Cc. The explicitly
addressed channel sends the reply from its own mailbox, independent of sync
order; Bcc/alias mail remains eligible when no other channel of that responder
is explicitly addressed. Missing trusted arrival time or RFC reply
reference cannot trigger an automatic send. A completed live scan also marks
the history baseline complete for an empty or short mailbox; reaching the
last page never replays already stored history.

Human and agent Clients email replies share `sendCommsMailboxReply`, the
durable stream claim and SMTP dispatch admission. Dispatch rechecks the
current agent role, same team, manager grant, live monitor, paused/taken-over
conversation and send fence. Ambiguous SMTP delivery retains its claim and
is never automatically retried.


An administrator who belongs to the mailbox's team may enroll a team-owned
`MailboxConnection` as a `CommsEndpoint`. Enrollment starts read-only and stores
bounded provider history as operational `CommsConversation`, `CommsStream`, and
`CommsMessage` rows. Personal mailbox connections cannot be enrolled. A team
member may read the endpoint; response, claim, note and state authority require
an explicit endpoint responder or manager grant. Assignment requires a manager
grant, and the assignee must remain an active member with responder access to
every endpoint in the conversation. In a UOA-bound organization, live UOA team
membership and roster determine eligibility; local membership rows do not
substitute for the identity provider.

The endpoint manager is a team administrator with an explicit manager grant.
They manage grants and a named monitor. Activating the sender requires a recent
successful history sync, complete (untruncated) history, an active connection,
an eligible monitor, and recorded handover from the prior sender. Enrollment
does not imply sending authority. An enrolled endpoint's human reply goes
through the conversation's assigned responder, stream claim and revision fence; the ordinary
`/mail` send route is refused for that connection so it cannot bypass the
claim. Imported history carries no fresh reply obligation. New inbound mail
retains its receipt clock across replay, and disposition changes or human
takeover advance the send fence. An uncertain SMTP result remains pending for
reconciliation and is never represented as a successful delivery.

Claim, assignment, reply-disposition, endpoint grant, monitor and sender
activation decisions write an append-only `CommsActivity` in the same
transaction as their state change. A grant change advances the send fence of
linked conversations. Immediately before SMTP dispatch, the current grant,
assignment, stream claim, fence and live team entitlement are checked again.
After remote entitlement returns, endpoint, grant, conversation and stream
admission is serialized in one transaction, with the durable stream claim
updated at that boundary. Changes committed before admission block the send;
an already admitted provider request remains in flight. An uncertain send
retains its RFC Message-ID and send-action ID, so a later provider refresh can
match it, settle the obligation and release the claim without retrying SMTP.
At reply claim time, the stream stores a durable claim on each currently
unanswered inbound message. Successful delivery settles only those claimed
messages; an arrival imported later remains due even if its provider timestamp
ties or precedes the original message. Terminal failure releases the claims
without marking them answered. A bounded worker sweep and same-key replay
recover a crashed reply from its durable mailbox send action. A stale reply
with no send action fails after two minutes under the endpoint/stream locks;
an in-flight or uncertain send keeps its claim until provider reconciliation.
Recovery never issues a second SMTP send.
If staff change the conversation after dispatch admission, the older send's
completion cannot overwrite that newer explicit resolution. Its captured send
fence must still match before delivery changes the conversation to Waiting on
customer; a fresh reply from an unchanged resolved conversation may do so.
An owner handoff changes the fence but does not itself resolve the work; when
delivery clears the last obligation, an ordinary open conversation still
becomes Waiting on customer.
A newer explicit Snoozed, Resolved or inactivity-closed state survives older
send settlement, even when a later inbound obligation remains. Terminal
settlement advances the conversation revision so a stale UI edit cannot
overwrite its resulting state.
Provider echo and history refresh update transport evidence and receipt clocks;
they do not rederive workflow state from the latest outbound message. Only a
new eligible inbound arrival reopens a resolved conversation for a reply.

The Clients history is an explicit shared-account exception to ordinary
connected-mail no-store reads. It is team-entitled operational history, not a
copy of someone's personal mailbox or a general CRM. Provider refresh runs
automatically on a bounded queue cadence after explicit team-admin
enrollment. Each receive-only job names the endpoint's configured manager
monitor and rechecks their exact endpoint grant, local organisation/team
membership or current Nessie UOA account-link epoch and live UOA team reach
before provider calls. A retry repeats admission; an unavailable directory
stops publication and records temporary health, while lost monitor authority
records a reauthorization remedy. The sender's active/read-only cutover state
is separate from sync health. Personal mail never enters this queue. The
endpoint's provider stream remains distinct from the operational conversation so later channels
can join without changing provider history identity.

The worker queues a bounded receive sweep every 60 seconds. One durable endpoint
claim prevents overlapping automatic and manual refreshes; each provider read
renews that claim and each database import and checkpoint checks its identity.
An expired run may be replaced, but cannot publish or overwrite the replacement's
cursor or health. Managers can request a manual refresh using their own live
reader authority; it never borrows the named monitor's grant, and success by a
different manager does not clear a monitor reauthorization warning.
Automatic intake checks the newest provider page on every run, then one
continuation page from a durable live cursor. The provider's stable UID window
lets a queued continuation resume after restart; the worker immediately queues
the next bounded page while one remains. `catching_up` stays visible until the
live cycle completes, and `lastSyncedAt` names the last fully completed cycle,
not the latest partial page. A stale UID-validity cursor restarts from the
fresh head without clearing the separate explicit history cursor.
The Clients Channels list shows sync attention only to endpoint managers. Its
account detail has the incoming-mail status, last completed cycle, and a manual
Sync now action for callers with their own live reader authority. Catch-up is
shown until the continuation finishes. A lost named monitor directs managers
to the existing monitor control; provider reauthorization opens the canonical
shared mailbox settings at the owning team's Company connections. Neither
remedy changes sender activation, and a manager's manual success does not hide
the named monitor's unresolved authorization failure.

- **Three tool families, deliberately disjoint.** `mailbox_search` /
  `mailbox_read` / `mailbox_send` act on a connected mailbox; `gmail_*` acts on
  the requesting person's Google account through Google's API; `email_*` acts on
  the agent's own hosted mailbox and takes no handle at all. An agent holding
  two of them must never have an ambiguous send path, which is why they are
  three families rather than one with a mode.
- **A connected mailbox's attachments are named, not saved.** `mailbox_read`
  lists each attachment by name, type and size, and there is no
  `mailbox_attachment_save` beside Gmail's `gmail_attachment_save`
  ([google-workspace.md](google-workspace.md)), because the IMAP path cannot
  fetch a part without new protocol work: `MailboxMessage.attachments` carries
  no part reference to pass back; `ImapSession.fetchBodySection` fetches from
  offset 0 only (`<0.n>`), under the per-command response ceiling
  (`MAX_COMMAND_RESPONSE_BYTES`, 2,000,000 bytes) and the connected session's
  literal buffer (`MAX_CONNECTED_IMAP_LITERAL_BYTES`, 1,000,000 bytes), so a
  part over about 1 MB as sent cannot be read; and the transfer-encoding
  decoder is private to `mailbox-client.ts`. Saving one needs a part reference
  in `mailbox_read`, a chunked `<offset.length>` partial fetch in
  `@nessie/agent-mail` and an exported decoder; a saved file would then follow
  [file storage](file-storage.md) like any other, owned by the person the run
  acts for and stamped with the mailbox's scope.
- **One list, one page, two homes.** A mailbox is a row of the one accounts
  list (`GET /api/accounts`, [accounts](accounts.md)): personal ones on
  `/settings/accounts` (Mail and calendar), shared ones on Admin › Email
  addresses (`/admin/email-addresses`, the selected team's mailbox rows beside
  Phone numbers, for owners and admins) and on `/admin/connections` at their
  team's scope (`?scope=team:<id>`, which lists that team's accounts and shares
  a new mailbox with it). Email addresses' **Add address**
  (`/admin/email-addresses/new`, also the Clients Add channel dialog's Email
  doorway when the team has none) is the guided flow: this connect flow
  unchanged for the selected team — the only team the server connects one for
  — then *Agents with access* (`AllowAgents`) for the new account, then the
  Clients enrolment (`POST /api/comms/endpoints`), which it may skip; once the
  address is connected, closing a later step keeps it. A row opens the one
  account page — `/settings/accounts/mailbox:<id>`,
  `/admin/email-addresses/mailbox:<id>` (Back returns to Email addresses) or
  `/admin/connections/mailbox:<id>` —
  with its own controls (`MailboxAccountControls`: Open mail, Test,
  Disconnect), Agents with access, Check access and Used in. A mail surface's
  "Open mailbox settings" opens that account page itself — a shared mailbox's
  on Company connections, a personal one's on Connected accounts — and the
  Clients browser suite (`test:e2e:comms`) walks it from a channel whose
  mailbox needs reconnecting. Agents with access is `AllowAgents`: the
  per-agent access row, written through the one grant route (`PUT
  /api/accounts/mailbox:<id>/agents/:agentId`, which calls
  `setMailboxAgentAccess` under `loadManageableMailboxConnection`, exactly as
  the mailbox route does), with the agent's own mailbox tools shown beside
  each row as they stand and never written by it — the two decisions stay
  two. A connection no agent may use does nothing, and the page says so
  after connecting. Connecting resolves
  and proves both legs before it stores, and only a provider rejection
  (`auth`-kind) flips a connection to `needs_reauthorization`. The personal
  doorway, Connect email on Connected accounts' Mail and calendar tab, is
  address-first (Mail's **Connect a mailbox** asks Gmail or another address
  first, then opens this same flow at its address step): a server-approved Google or Microsoft OAuth route starts its
  native connector, while an IMAP/SMTP route asks for a
  password and lets the server find the endpoints, escalating one question at a
  time only when it cannot. A team shared mailbox stays Model A-only and never
  starts a personal OAuth connection.
- **One live review surface, several content-free doorways.** `/mail` owns the
  connected-account list, structural thread view, bounded conversation reader,
  and human compose/reply flow for Gmail and SMTP/IMAP. The provider remains the
  source of truth and every read is private and no-store. `mail_present` may
  leave an account, thread, compose, or up-to-ten-thread selection pointer in a
  disclosure-scoped agent message. A selection renders bounded live rows in
  chat only after the current viewer passes the same account check; the pointer
  contains no query, sender, recipient, subject, snippet, or body and the client
  repeats live viewer
  authorization before it opens. Search/read and Gmail-draft tools return the
  same canonical review references. `mailbox_compose` uses the universal
  AgentCard form: **Send** is explicit human authority for the exact submitted
  email through the current owner/team send service, while **Edit** claims and preserves
  the current non-secret draft fields without requiring an incomplete draft to
  pass send validation. It opens the canonical `/mail` composer through the
  shared router. Its opaque
  card reference restores the claimed, viewer-scoped draft after reload; the
  account is authorized again before it renders. A Gmail draft doorway also
  renders its owner-authorized live preview in chat with direct **Send** and
  **Edit** actions; Send uses the same human Gmail draft route, while Edit
  opens that same composer. Canonical form Send does not wake a model or ask for a second approval;
  an ordinary agent send outside this form still crosses its existing approval gate.
- **Complete Gmail reads and external side effects are replay-safe.**
  Agent message/thread reads impose no cumulative HTTP/body-byte or MIME
  count/depth allowance. Outbound draft files are captured under the send limit
  of 10 files and 25 MiB total; their digests bind approval to the bytes. Iterative MIME traversal reads complete valid messages;
  human cards keep bounded previews. Metadata fan-out retains a concurrency ceiling. Gmail draft create and SMTP send
  actions use durable user or run/tool-call identities. Changed content cannot
  reuse an earlier Gmail create action, and an ambiguous Gmail or SMTP outcome
  is terminal rather than eligible for an automatic retry. Mail audit entries
  record only structural action ids and the distinct held, undone, sent, or
  delivery-unknown stateâ€”never recipients, subject, or body.
- **A direct Gmail send retains its provider draft.** Gmail exposes no atomic
  compare-and-delete for drafts, so deleting a captured version after sending
  it could erase a newer owner edit. The durable Nessie action is sent exactly
  once; the provider draft remains for the owner to manage in Gmail.
- **Compose recovery fails closed.** Recipient syntax and deterministic MIME
  construction are checked before a browser mutation, while the server remains
  authoritative: invalid local content makes no provider request and leaves an
  editable Gmail draft untouched. A durable Gmail action is reconciled through an owner-only,
  content-free status route: only a future held send offers Undo; `dispatching`,
  expired `sending`, `updating`, `update_unknown`, and unknown delivery never
  expose a resend. A live SMTP replay reports `dispatching` without another
  dial; only its stale-claim sweep may mark it unknown. Gmail drafts containing
  non-plain MIME remain provider-owned, show their metadata, and
  offer Gmail rather than a lossy PATCH or local Send. Gmail MIME parsing validates provider structure without refusing valid headers,
  parts, nesting, attachments, filenames or decoded bodies for an effort budget.
- **Ordinary Clients email requires human Send.** Email grants wake their
  agents for proposals. The worker's approval gate, reply admission/replay and
  final locked SMTP boundary require a human decision in every ordinary mode, including
  legacy `auto` grants and calls without explicit selected-email coverage.
  Only the server-verified consumed human approval of
  the exact continued `clients_reply` call permits that reviewed send; a
  supplied approval flag, changed words, another tool call or another run does
  not. This never authorizes an agent to approve its own proposal.
  A named `on_request` agent retains the same pinned full preview and reviewed
  Send for a manually requested proposal; this does not make arrivals wake it.
  The account's Agents section offers **On request** and **Draft**. Retained
  `auto` rows display as Draft without a read-time write; explicit reauthorization
  updates only the chosen row. Email status describes ordinary drafts. The one
  bounded exception is the intentional Share-answer path below: its fresh wake
  retains a server-created kickoff binding and current authority; neither a
  legacy role nor a generic receipt supplies that permission. Private PA sender
  consent remains its distinct exact Email Trigger contract. Other providers
  retain their existing controls.
- **Exact mail approval is private and short-lived.** A pending
  `gmail_draft_send` or `mailbox_send` approval may fetch one frozen full
  envelope/body preview only for its pinned approver; public approval reads
  never contain that content. The client drops the preview at resolution, and
  Gmail send still checks the frozen draft fingerprint and consumed human
  decision at final dispatch. Saved Google standing grants apply to Calendar
  only; neither those grants nor any connected-mail access mode waive email
  review. Direct human undo holds carry a server-written content fingerprint;
  legacy holds without it return to the same unsent draft for review.
- **SMTP/IMAP searches are recent and explicit about their boundary.** A search
  walks at most twenty structural UID windows (the newest 2,000 UIDs), never a
  mailbox-wide `SEARCH`; when it has not filled the requested result limit by
  then, the tool says that older matches may exist. Connection verification
  reads the selected mailbox's scalar `EXISTS` status instead of a UID list.
  The conversation reader discovers related messages through those same bounded
  UID windows and header PEEKs, comparing exact Message-ID, In-Reply-To and
  References relationships. It does not rely on a provider's header-search index
  or optional THREAD grouping: either can omit live replies that the list shows.
  Discovery inspects at most 2,000 headers in batches of twenty and retains at
  most 500 candidate UIDs; signed seed/root validation still authorizes the
  bounded body selection. A capped scan or unavailable text is disclosed as an
  incomplete conversation. Discovery never marks mail read; only rendered
  message IDs may enter the separate human mark-read action.
- **Account lifecycle is available from the Personal Assistant without making
  chat a credential surface.** `email_account_list` returns the exact kind and
  id for every Google/Microsoft account the person owns and every SMTP/IMAP
  mailbox they may administer. The list it returns is the mailboxes the caller may *administer*, not the
broader set they may see: membership makes a shared mailbox visible, and only
an owner or admin may change one, so listing by visibility handed the model
ids whose every mutation would be refused.
`email_account_connect` posts a doorway into the
  same address-first form used by Connected accounts; it accepts no password, server, or
  OAuth-code argument. Connection status carries only fixed structural remedies: a provider's own
error text is neither persisted nor presented, and never reaches a run's
transcript, because a mail server chooses it. `presentMailboxConnection`
derives the remedy from `status` rather than returning the stored string, so
a legacy row cannot leak one either, and a migration sanitises the rows that
were already written.
`email_account_check` invokes the same provider resync or
  live two-leg mailbox test as the account card, and
  `email_account_disconnect` is structurally approval-gated before it invokes
  the same disconnect service. `email_account_agent_access` changes only the
  per-`(connection, agent)` row: it never silently rewrites that agent's tool
  policy. These lifecycle tools are Personal-Assistant-only and stay separate
  from the independently grantable `mailbox_search` / `mailbox_read` /
  `mailbox_send` content tools.
- **Discovery has no credential capability.** The authenticated discovery route
  accepts only an address plus explicit scope, fans out reviewed registry, MX,
  secure mail/JMAP/Exchange-Online SRV, and HTTPS autoconfiguration evidence,
  and returns separate configuration confidence and credential-destination
  trust. HTTPS uses `safeFetch` with IP pinning, same-origin redirects, a 64 KiB
  cap, and one three-second budget; declarations/entities are refused by the
  narrow autoconfig parser. A same-origin HTTPS autoconfig document that
  explicitly declares the requested email domain may delegate its endpoints to
  a shared server under another domain. A literal XML username must equal the
  requested address or its local part; it cannot substitute another identity.
  MX and uncorroborated external SRV records may
  classify but never produce `trustedImapSmtp`. A reviewed long-tail snapshot
  (`mailbox-ispdb.ts`) joins as one more *candidate*, never a short circuit:
  candidates are selected by evidence strength â€” autoconfig 90, mail SRV 85,
  snapshot 75 â€” so a document the domain publishes today always beats settings
  we verified once. Only the exact-domain reviewed registry stays network-free.
  The selected trusted candidate is then confirmed by an unauthenticated
  capability probe (`mailbox-probe.ts`, its own 2s budget, ports 143/993/25/465/
  587 only) that dials through the same vetting and holds no credential
  parameter at all: `confirmed` raises credential trust to 1, `insecure`
  withholds the configuration entirely and sends the person to manual settings,
  and an unreachable or skipped probe changes nothing â€” a transient failure is
  the connect step's error to report, not a reason to distrust a reviewed
  configuration. Manual settings remain an explicit user override and the dial
  path still re-vets every endpoint.
- **Connecting resolves the endpoints; it does not demand them.** A password is
  the one thing only the person has, so it is the one thing the form asks for.
  `mailbox-resolve.ts` then finds the endpoints *with* that credential â€” a fixed
  port matrix per leg (IMAP 993/143, SMTP 587/465/25, each with the one secure
  transport its port is defined to carry) across at most three hostnames
  (`imap.`/`smtp.`, `mail.`, the bare domain), first success wins. It is the
  step after `mailbox-probe.ts`, not a replacement for it, and the two stay
  separate files because the probe's guarantee is that it *cannot* carry a
  secret and a module that logs in cannot promise that. **A hostname the person
  did not type is probed credential-free before it is ever logged into**: only
  `confirmed` earns a login. Guessing a *port* on a host somebody named is safe,
  because TLS is pinned to that hostname on every dial and a wrong port cannot
  hand the password to a stranger; guessing the *hostname* is the part that
  could, which is what the gate covers. A refused credential ends the whole
  resolution rather than replaying the password across a host's remaining
  ports â€” that traffic is what gets an address blocked. A hostname the person
  typed is authoritative and no derived host is tried behind it, so the failure
  message stays true.
- **Every server field is optional on the wire, and absence means "resolve it".**
  `CreateMailboxConnectionBodySchema` accepts `server`, `imap*`, `smtp*` and
  `username` as optional; a field that is present is an instruction used exactly
  as given, never second-guessed. That is what makes one route serve the whole
  ladder, and why the browser must leave a field out rather than post a
  placeholder â€” a port input defaulted to 993 posts 993 and silently disables
  the sweep. Blank is therefore the default on every screen, the advanced form
  included, where a port and a transport may both read "Automatic".
- **A refusal is per leg, and the form asks only for what is missing.** The
  refusal carries a `MailboxConnectionDiagnosis` â€” `ok`, `failure`, `host`,
  `port` for each leg â€” in the error envelope's `details`. It exists because
  "could not connect this mailbox" is true of every failure and therefore tells
  nobody what to fix, while "we connected to your incoming server but could not
  reach an outgoing one" names the single remaining problem. The ladder
  (`nextStepAfterConnectFailure`) climbs one rung per refusal and never repeats
  a rung: password, then one mail-server hostname, then the one leg still
  missing with its working partner pinned, then every field. A rejected
  credential does not climb at all â€” every screen above would be asking somebody
  to fix a server that is fine. The sentence above each rung is translated
  from the refusal's code, except where the per-leg diagnosis is more specific:
  when neither leg reached any server (`unreachable` or `no_candidate` on both)
  the server step says no mail server was found
  (`mailboxConnectFailureMessage`), never the code's "we found your settings".
  Browser coverage is `admin/e2e/mailbox-onboarding/`, which asserts the posted
  payload as well as the screen, because a form that posts an untyped port
  looks identical, and pins the en-GB copy it asserts;
  `admin/e2e/email-addresses/` (`test:e2e:email-addresses`) walks Email
  addresses' guided flow at 1280 and 390 px and asserts the team-scoped
  connect, the agent grant and the Clients enrolment it posts.
- **Seams.** Protocol clients live in `@nessie/agent-mail` (`dial`, `wire`,
  `smtp`, `imap`, `mailbox-client`) beside the SES transport, because MIME
  building and address handling are transport-neutral and `buildOutboundMime`
  serves both models. They are hand-written rather than a mail library: the dial
  must open to a just-vetted literal address with SNI pinned to the configured
  hostname, and a client that owns its own socket cannot be given that.
  Lifecycle and the credential chokepoint are in `@nessie/team-admin`
  (`mailbox-connection*.ts` and `comms-connection-management.ts`); provider
  routes and agent tools call those same ownership predicates and mutations.
  The routes are `/api/mailbox-connections*`; the
  only tuning is `NESSIE_MAILBOX_TIMEOUT_MS` (20s).


## Structured email results in chat

`mail_present` renders a single thread or a fixed selection (up to ten thread
references per card) through `EmailChatCard`, using the shared `ChatCardShell`.
Agents present connected email results with this tool rather than prose lists
or universal action cards. No subject, sender or body is persisted in metadata;
each viewer reads the selected conversations through the ordinary mail API.
Rows show sender, subject and date, expand in place to a fifteen-line text
preview, and offer **Show whole email**. Preview text deterministically collapses
consecutive blank lines (including whitespace-only lines) to one visible empty
line, for both plain text and HTML; the full reader preserves original formatting.
That action rechecks the live read and
opens the shared conversation reader in a full desktop dialog or the canonical
Mail page on mobile. Lists retain their selected IDs and order across reloads;
new mail cannot replace their rows. An unavailable row stays visibly unavailable.
Neither arrival nor scrolling opens a message automatically. Compose and
account-wide navigation keep their existing workflows. Remote images remain
blocked until explicitly revealed in the full reader.

The shared-mailbox connect dialog inherits its destination from its doorway,
without asking for the team again. Company connections passes the explicit
`team:<id>` administrative scope selected in its header; the chat doorway uses
the authenticated active team (`me.context.teamId`). Switching that scope or
the authenticated account/organization resets
the open form. No destination falls back to the first accessible team, and a
missing team cannot submit a shared-mailbox connection. The Company connections
scope switch remains an intentional cross-team administration control.

### Direct private mailbox transfer

`transferPrivateMailbox` is the single ownership-change service for SMTP/IMAP
connections. Only the current private owner may initiate it. The selected team's
live UOA roster supplies recipients and is re-read for mutation; an unbound
installation checks its active local roster. Organisation administration standing
never grants another person's private mailbox. Profile and membership information
from UOA stays display-only, joined through stable subject references.

The service locks the mailbox row, compares its captured owner and
`ownershipRevision`, changes the owner, increments the revision, clears all agent
grants, revokes its event lease, clears its arrival baseline and appends a
structural audit entry in the same transaction. The new listener establishes an
inert baseline, so transferring does not replay old mail. The sealed
credential and historical send receipts are preserved. There is no invitation,
recipient acceptance or shared-mail conversion. The home and doorway are the
existing private AccountPage's **Transfer mailbox** control and its standard Dialog
with the shared RecipientBar, offering humans from the selected team only.

Final private SMTP admission takes the same row lock and checks current owner,
status and ownership revision. A request admitted before transfer may finish;
a prepared request cannot be admitted afterward. Provider-live human and agent
reads check the captured ownership again before returning mail. A transfer away
and back cannot revive stale work because the revision never goes backward.
Retest and disconnect use the same captured tenant, owner, team and revision.
Disconnect deletes through an atomic comparison; an old owner cannot delete the
recipient's connection. Retest checks before dialing and conditionally records
its verdict after provider work, refusing late results and status changes when
ownership has moved. Already admitted provider tests may finish. A fresh current
owner can still retest a connection needing reauthorization. Shared management
keeps its existing selected-team owner/admin gates.

Focused boundaries and the desktop/phone journey are in
[private mailbox transfer verification](../testing/private-mailbox-transfer.md).

## Arrival events and recovery cadence

The account detail owns the recovery poll interval (default ten minutes,
optional 1–1440 minutes). `email_account_sync_settings` exposes the same
read/set/reset control to the PA and Agent Designer: omit `pollIntervalMinutes`
to read, integer minutes to set, or `null` to reset. It returns effective cadence
and the canonical account doorway. A live requester is required for this
control, incoming-action writes and Clients helper access; unattended PA or
Designer runs cannot configure standing work or grants. New email controls
resolve the requester's fresh UOA role/team entitlement in a bound organisation
and fail closed on denied or unavailable authority. Local-only installations
use their current local membership. Both UI and tool cadence changes share one
writer with locked current ownership and membership checks, updating only the
interval and audit; immediate arrival events, saved cursors, credentials,
reader choices and send approval are independent.


The worker owns authenticated IMAP IDLE sockets through expiring database
claims. Current ownership, credential endpoints and live UOA subject/epoch/team
entitlement are rechecked before dial/read and each lease renewal. Shared
listeners use the connecting manager's authority; unavailable UOA checks fail
closed and retry. Native watch renewal and sync use the same live-authority
helper. A revoked owner or local Gmail read block stops further mail use.

IMAP observations compare UIDVALIDITY, UIDNEXT and visible count through a
transactional fingerprint CAS. Only an established UIDNEXT increase with the
same UIDVALIDITY is an arrival trigger; changed status still invalidates the
provider-live UI and wakes explicitly enrolled Clients endpoints. The optional
arrival hook runs inside the CAS transaction, so a caller can enqueue a durable,
content-free notification under captured owner/team authority. Initial baseline
and history imports never trigger replies. Concurrent sync jobs retry behind
leases; expired leases and provider cursors recover without manual row edits.

Reconciliation timestamps are independent of event/status timestamps. Every
account retains a ten-minute recovery poll; the account settings page's optional
1–1440 minute interval is owner/team-manager managed and audited. Gmail watch
renews daily; Graph renews before expiry and handles lifecycle recovery. Google
push requires a signed exact audience and push service-account identity; Graph
requires its retained constant-time clientState check. Tokens never enter queue
headers or logs. Native normalized mail persistence is a content-free replay
receipt, and the migration removes former copied mail body/profile fields.

See [configuration and tests](../testing/mail-arrival-events.md).

### Human read state and compose cancellation

A provider GET, automatic refresh, agent read or chat preview remains a PEEK.
Opening a conversation in Mail explicitly posts its displayed message IDs to
`POST /api/mail/accounts/:source/:accountId/threads/:threadId/read`. Gmail removes
only their `UNREAD` labels (requiring the already granted `gmail.modify`
capability); IMAP adds `\Seen` only after live thread membership, UIDVALIDITY and
current mailbox entitlement checks. Messages arriving after the displayed
selection remain unread. Explicitly opening a conversation preview marks its
displayed selection too; automatic preview offers and background reads remain PEEK. Failed writes restore the list and refetch provider
truth; unread-only views optimistically remove the opened row.
The unread indicator clears on the first human open. Idempotent mark-read writes and
mailbox reads retry temporary provider failures at most twice; confirmed reads
update the list without immediately refetching stale
provider labels. An exhausted write restores only its own row and shows a
localized inline error. Conversations known to be read in the list do not issue another write.
The initial mailbox list continues loading beside a direct conversation open; if it
has not arrived when the read is confirmed, it resumes from provider truth.
The message belongs to that account, folder and conversation; navigating elsewhere
does not carry it into another email. Folder Save uses the shared form-error
presentation for transport and authorization refusals.
Mail Settings opens the canonical account detail directly: Company connections
for shared mailboxes, Connected accounts for personal mail. The doorway carries
no team override and needs no mailbox-list lookup; the selected team still
governs server entitlement and separates cached folder policies.

The canonical compose tool posts the existing AgentCard form directly. Empty
optional Cc and Bcc rows are omitted in both open and settled cards, including
the normalized empty recipient arrays recorded by Send. Nonempty recipients
remain visible; existing recipients remain editable in open forms, and
Edit opens the full Mail composer to add recipients. A mail
form's Cancel uses a structural non-submitting action, claims the card once,
closes it and publishes its updated state. It creates no response message,
agent wake or inference continuation. Compose forms never park a waiting run.
Send directly uses the existing human connected-mail send service. The server-only
`AgentCard.mailCompose` record fixes the source, account, folder and reply references;
generic `card_post` cannot attach it. Current human ownership/team entitlement is
checked again. The first press freezes the exact submitted recipients, subject
and body, and the card UUID identifies the durable provider send. Identical lost-response
retries never dispatch again; altered retries and Cancel/Edit after a send starts
are refused. Gmail retains its existing undo interval. No Send response wakes a
model or creates a second approval prompt; ordinary agent send tools retain their
approval gates. IMAP reply UIDs retain their folder and UIDVALIDITY through PEEK.
Human folder reads, mark-read writes, compose replies and cache keys use that
same structural folder reference.

Admin → Email addresses now joins the current viewer's personal mail accounts
with the selected team's shared mailbox accounts from the existing account
inventory. Google and Microsoft OAuth accounts remain personally owned and
private; another person's OAuth account is never listed. Every row and the
in-mail settings action open the same canonical account detail.

### Folder action policy

A connection stores content-free mail action settings per selected team. An
unset whole-mailbox policy is No action. The root never offers Inherit, because
it has no parent. Older stored whole-mailbox Inherit values read as No action;
new UI and tool writes reject root inheritance. A folder's Inherit choice
reads that team's whole-mailbox default. Provider Sent, Junk/Spam and Trash placement
has a No action default. Sent is identified by IMAP `\Sent`, Gmail `SENT`, or
Graph’s well-known `sentitems` identity, independent of the translated folder
name. An IMAP server advertising `SPECIAL-USE` receives `LIST RETURN (SPECIAL-USE)`
so it must include its folder roles; ordinary LIST may omit them
([RFC 6154](https://www.rfc-editor.org/rfc/rfc6154.html#section-2)).
These are defaults: a person may explicitly choose an agent or Inherit
for legitimate workflows. An explicit authorized folder-agent choice admits it;
an explicitly saved Inherit on the excluded folder can use a named, currently
authorized whole-mailbox default. Legacy whole-mailbox Inherit reads as No action.
Google Spam/Trash and Microsoft Junk/Deleted IDs come from provider metadata.
Each actual excluded label needs its own explicit choice: an Inbox override cannot
admit Spam, and ambiguous excluded multi-label placement fails closed. For Gmail messages with several labels, an explicit No action wins. One
explicit agent wins over inheritance; conflicting explicit agents fail closed.
Routing consumes existing tool and mailbox grants and never creates permissions.
A private mailbox's settings in one team do not overwrite another team's policy.

## Unattended mail outcomes and read disposition

The existing private routed mail event and Clients email responder flows own unattended mail processing.
Their durable delivery/conversation facts establish this scope; interactive requests and other
trigger kinds continue to publish their normal replies. After a successful mail run, a structured
model judgement chooses `notify` or `silent` from the standing instruction and completed outcome.
The model judges meaning in every language; application code never matches prose or keywords.
Ignored mail and a completed routine standing instruction default to silent. A useful draft,
required decision, actionable finding, failed tool, approval or access notice stays visible.
Malformed or unavailable judgement preserves notification.

Silent completion uses the normal atomic run completion and durable follow-up, retaining run,
invocation, tool and task audit without a message, notification, reaction or rolling status row.
Approval and automatic continuations retain the trigger and resolve the exact initial delivery
through bounded, same-agent/thread/organisation and unchanged-principal run ancestry. The initial
receipt keeps its unique dispatch run; a continuation never claims a second delivery slot. Mail
eligibility and live private-owner/team admission are rechecked on the continued run.
The current folder routing policy and actual native provider placement are authoritative
at retry and queued admission too; inherited Spam exclusion cannot defeat an explicit
authorized folder override.
Unattended text is withheld from streaming until disposition. `mail_present` holds its authorized,
content-free Mail doorway in the run instead of publishing an early “Open mail” card; a notify
completion carries it on the single final message. Its typed deferred output contains only
`delivery: "deferred"` and `reviewUrl`, without a fabricated message reference. Gmail drafts similarly defer the doorway;
a prepared draft or an actual decision card requires attention. `mailbox_compose` posts the shared
compose/reply card directly for mailbox or Gmail, with Send, Edit and Cancel. It uses no waiting
run: Send directly uses the human Mail route; Edit opens the canonical Mail surface and Cancel
closes the card without waking a model. An unattended compose card is the delivered answer,
so completion adds no duplicate prose bubble; a later failed-tool notice still appears. Explicit interactive presentation
continues to post immediately. No already-published record is deleted to manufacture silence.
Crash-resumed mail runs restore those structural card/failure facts from their exact run-owned
card and tool audit, checking the same agent, conversation and organisation before disposition.
Correctable catalogue/argument corrections keep their failed ToolCall
history and a typed, exact-call TaskEvent receipt committed in the same transaction.
If later settlement updates that same call to a real failure, an atomic append-only
revocation prevents its old correction receipt from hiding the new failure.
They do not force a duplicate completion acknowledgement after a successfully
posted mail form. Action failures and unclassified older failures remain visible;
human chat keeps its ordinary final answer.
Unattended mail arrival runs propose Gmail replies through `mailbox_compose`
without creating or updating a provider Gmail draft first. The dispatcher
refuses `gmail_draft_create/update` in that typed scope before credential or
provider access and returns a correctable route instruction. The same exact-call
audit and crash recovery classify this correction; real provider, access and
other action failures remain visible. Direct human Gmail draft tools and the
human Mail editor retain their provider-backed workflow and send authorization.
IMAP compose and send preserve `{folder, uidValidity, inReplyToUid}` from the actual read.
Every UID reply requires UIDVALIDITY, including default and case-insensitive INBOX; PEEK checks that epoch before fetching,
and a changed epoch or missing referenced message refuses before SMTP. A folder-local UID is
never interpreted as an INBOX UID. The canonical Mail doorway carries the structural folder. Only the server's canonical compose tool
persists an immutable `AgentCard.mailCompose` binding containing the entitled source/account and exact
reply references. Generic `card_post` cannot supply it. The human Send route rechecks current viewer
and selected-team entitlement, derives From from the account, validates editable fields, and uses
card-scoped durable idempotency. No subject, recipients, body or credential enters this binding.

`mailbox_read` remains `BODY.PEEK`; agent inspection never changes a person's unread state.
`mailbox_mark_read` is an independently granted connected-mail tool for an explicit standing
instruction or interactive request. Input is `{ connectionId?, folder?, uidValidity, uids }`:
folder defaults to INBOX and UIDs are 1–50 distinct positive unsigned 32-bit integers.
Search/read return the selected folder's UIDVALIDITY. The tool selects that exact folder,
requires matching UIDVALIDITY and verifies every UID still exists before one additive
`UID STORE <exact-list> +FLAGS.SILENT (\Seen)`. It neither sends mail nor changes other flags.
A missing message or changed UIDVALIDITY refuses the whole operation.

Immediately before STORE, the mailbox connection row lock serializes against ownership transfer
and grant changes. The live selector rechecks the explicit agent grant, private effective owner
and grant issuer (including the owner PA), ownership revision, active status and selected-team
boundary. The lock remains held through that bounded provider write. Credential failures use the
existing reconnect remedy, while revoked or transferred access cannot execute the disposition.
Folder actions share the canonical account detail page. Both Mailbox settings
and Email addresses open it. Private IMAP routes use the same owner-private
agent home as ordinary agent conversation delivery; Gmail offers only the
Personal Assistant's existing identity delegation. Shared IMAP incoming actions
use the same explicit mailbox-access and reading-tool
grants as Check access, independently of Clients enrollment. A selected agent
wakes in the configuring manager’s private conversation, with the manager’s live
team authority, current ownership revision and mailbox grant checked before fan-out
and again before inference. It never gains automatic sending. Clients continues
to import its enrolled mailbox under its monitor authority; a dedicated incoming
mail action does not also start a Clients responder run.
Selecting an agent creates a server-owned exact-account event trigger for
private delivery. Folder Inherit resolves the whole-mailbox choice; No action
starts no generic reader run. With no generic reader selected, existing explicit
owner-private PA notifications retain their saved instructions and authorization.
A selected reader takes precedence over those watches, preserving one incoming
reader wake. Current settings, owner revision and grants are checked
again before queued inference.

iCloud Mail is offered in the mailbox picker. Its existing address-first flow
uses Apple app-specific passwords and automatic secure IMAP/SMTP discovery;
it does not offer an Apple OAuth flow. Provider setup references are
[Apple's server settings](https://support.apple.com/en-ie/102525) and
[app-specific passwords](https://support.apple.com/en-us/102654).

Saving IMAP folder actions establishes any missing non-Inbox provider STATUS
baseline before the settings transaction. The owner revision and connection
configuration are checked before each metadata read and again under the save
lock. Concurrent arrival cursors are preserved. A private mailbox transfer
clears folder settings and baselines and disables the former owner's dedicated
routing triggers in the same transaction as the ownership change.

Clients draft-mode email replies render through the same canonical card block
renderer as personal mail compose forms. The full frozen recipient, subject
and body are fetched from an approver-authorized preview route. Send approves
the original immutable `clients_reply` proposal; its existing consumed proof
and live endpoint grant still control SMTP. Cancel rejects the original
approval and closes the existing card without an acknowledgement, continuation
or model job. The same quiet Cancel applies to hosted, Gmail and connected-mail
email approvals; other provider approvals keep their existing terminal notices.
Editing a frozen approval requires a new proposal.

Graph folder discovery follows provider child-folder identities and resolves
Junk and Deleted items through their well-known resource addresses. The
Graph v1 folder query does not request beta-only `wellKnownName` properties.
See [Microsoft's folder resource contract](https://learn.microsoft.com/en-us/graph/api/resources/mailfolder?view=graph-rest-1.0).

Microsoft settings and delta sync share one bounded recursive folder discovery
(up to 2,000 folders, 20 pages per parent). At a completed incremental-cycle
boundary, current folders retain their exact opaque delta cursors, deleted folders
leave the inventory, and new folders receive a cutoff captured before discovery.
Their historic mail cannot wake an agent; arrivals after that cutoff remain eligible
across continuation pages and later deltas. Discovery never runs inside an unfinished
page sequence, and an empty completed inventory still discovers new folders.

Folder settings require the provider's actual, nonempty label/folder name. An
incomplete provider response fails the read rather than displaying an opaque ID
as a name or omitting a real routing row. Native account ownership uses the
connection table's nonnullable personal owner; shared/private IMAP ownership uses
its separate selected-team/person predicate and captured ownership revision.

## Sending attachments

The Mail composer keeps finished uploads through reload. Existing Gmail drafts
persist only uploaded file references and opaque file-selection fingerprints;
provider message content stays live. File controls lock while sending or waiting
for an unresolved send action, so the visible selection matches the send attempt.
Undo restores the provider's file selection without duplicating uploaded references.

Mail compose/reply for Gmail and SMTP/IMAP uses the shared upload picker;
finished uploads survive draft reloads, and Send waits for successful uploads.
`mailbox_send`, `gmail_draft_create` and `gmail_draft_update` accept stored
`attachmentIds`, with live file ACL checks before the provider call. Clients
human and agent email replies share their existing sender claim and SMTP
transport. Agent file sends retain the source holder rather than broadening
file access to a Clients conversation. All paths accept up to ten files and
25 MiB combined bytes. Gmail edits retain provider files and append distinct
selected files; approval and dispatch bind each file's SHA-256 digest.
See [attachment sending verification](../testing/email-attachments.md).

## Reading formatting and received files

Connected and hosted mail share `MailboxWorkspace`. In a split layout its
email list has the shared `ColumnEdgeResizer` pill, supports pointer/touch drag
and keyboard resizing, and remembers the committed width in device-local
`localStorage` (`nessie.mail.listWidth`). No server preference or device sync
is involved. A narrow allocation clamps the displayed width to preserve the
reader without replacing the saved preference; phones retain their full-width
list and route-based reader. The local headless
`pnpm --filter @nessie/admin exec node e2e/connected-mail/layout.mjs` journey
checks drag, keyboard, reload, mailbox changes, narrow allocation recovery and
idle scrollbar hiding for every shared menu in desktop and mobile shell modes.

The shared `EmailMessageBody` renders sanitized HTML in `EmailHtmlFrame`, a
borderless, script-disabled iframe. Sender table layouts, presentation attributes,
inline styles and filtered embedded stylesheets are isolated from the app CSS.
Stored stylesheets have an inert type activated only inside the frame, so cached
older readers cannot apply sender CSS to the application.
No app borders or padding are applied to email tables. A parent-owned
ResizeObserver measures the content after loads and width changes and grows
the frame to its full height; only the conversation scrolls. Fixed-width mail
scales to fit narrower readers. The shared PostCSS presentation grammar removes
resource-loading CSS, positioning, imports and font downloads; iframe CSP also
blocks scripts, forms and unsolicited resource loads. Links are colored and underlined;
plain-text mail retains its whitespace and exposes explicit web and email
addresses as safe anchors. Remote images require a per-message choice, including
when the reader switches messages without unmounting.

Received attachments have their names, sizes, preview and Download controls in
both connected and hosted mailbox readers, including messages with no text body.
Images, PDFs and text open the shared
attachment viewer; other formats download. Connected files are read live through
`/api/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments/:attachmentIndex`.
The route rechecks the account entitlement, provider thread/message membership
and IMAP UIDVALIDITY before returning at most 25 MiB, with private no-store and
an attachment disposition. It creates no durable file or identity copy. Hosted
files continue through FileService's existing attachment ACL. Previewed text is
escaped, including HTML attachments; image SVG is download-only.

The focused headless `test:e2e:mail-reader` journey verifies CSS isolation, complete frame height, delayed image resizing,
first-open read recovery, visible links, file previews and download bytes at desktop and phone widths. Release
acceptance also opens existing emails in the UnlikeOtherAI team's live app and
verifies real provider attachment downloads there.


### Conversational incoming actions

`email_account_actions_read` and `email_account_actions_set` are callable builtins
for the Personal Assistant and Agent Designer, under their live requesting
member’s authority. Both call the same `@nessie/team-admin` settings service as
`GET`/`PUT /api/accounts/:accountId/mail-automation`. Read accepts the `accountId`
and `accountKind` (`provider` or `mailbox`) from `email_account_list` and returns
current policy, provider folder IDs, eligible agents, edit authority and the
canonical account-detail URL. Set adds `settings: { defaultAction, folderActions }`
and replaces the selected team’s complete policy. The default is `none` or an
eligible agent UUID. Folder values may also be `inherit`; unknown folders,
revoked tools or resource grants, root inheritance and foreign-team accounts
are refused. The tool never writes mailbox grants, tool policy or Clients roles.
Mail content and credentials are absent from both tool arguments and results.


The focused gate also assembles and authorizes the actual Designer toolset on its
live requester home DM, denying these verbs unattended and outside that home.
The Designer blueprint derives the same non-explicit-grant act-as-user tools from
the builtin definitions; dispatch uses the same live requesting-member handlers
as the PA, with each account's existing authorization.

The focused regression is `DATABASE_URL=… pnpm exec turbo run test:mail-product`
for schemas, runtime, agent-mail, team-admin, worker and API (an exclusive migrated
database for the worker leg). The local headless `@nessie/admin`
`test:e2e:mail-sync-settings` journey verifies whole-mailbox No action without
Inherit, provider Sent defaults with explicit edits, agent avatars at desktop
and phone widths, save/reload, failed saves and read-only controls. Browser
coverage stays out of CI.


Whole-mailbox No action also leaves independently configured PA notification
triggers intact. An existing `event` trigger for `comms.email.received` must
name the exact connection in its filter, retain its captured author/selected
team and target that owner's private PA home. The same event dispatcher and
retry admission recheck the active owner, account, team, PA reading tools and
mailbox grant. Neither an unfiltered event trigger nor a generic reader whose
dedicated trigger was deselected can use that path. Provider Sent/Spam/Trash
remain excluded by default. There is no automatic trigger creation, policy
backfill, grant copy or second notification transport.


Shared generic reader choices saved before shared routing support may have no
`routingTriggerIds`: the older writer created only private-account triggers.
Re-save the intended choices through the account form or
`email_account_actions_set` to capture the configuring manager's launch origin
and create their canonical triggers. Do not infer that author from the mailbox
creator or manufacture a grant/trigger backfill. Previously recorded arrivals
are not replayed as new mail; verification uses a fresh arrival, or a person
explicitly asks the agent to inspect an already received message in chat.

## Customer questions in a project channel

**Clients → Channels → the email account → Agents → Ask colleagues in** owns
the question target. Off is the default. A current account manager can select
one standard project channel in the selected team which they can read and the
named responder already belongs to. The adjacent link opens that same channel;
the existing Email Trigger's Clients source doorway leads to this account setup.
The live PA or Agent Designer uses the same `email_account_clients_access`
writer: read its named agent's `questionChannels`, then set `questionChannelId`
to an eligible ID (or null to disable). Omission preserves the target; legacy
`allowed` remains helper-only and cannot be combined with a target. Roles,
incoming readers and the existing primary responder are never changed silently.

Ensure the responder has `clients_ask` enabled. This ordinary shared builtin is enabled by default unless its agent policy denies it. Readback reports the current per-agent default/enable/disable verdict; an explicit denial links to the agent’s existing Access → Tools control. It is available only inside the
existing Clients tool family. An exact `clients.reply` customer wake can use its
current `clients_read` receipt to ask the configured channel. No generic channel
or card tool is granted. The server-authored card names the receiving mailbox,
customer, question and original message, with one answer field and **Share
answer**. This explicit human action releases only the submitted words for that
customer. Ordinary replies, incidental channel chatter and model-authored cards
never release content. Static card labels follow the viewer's language; customer
and colleague words stay unchanged.

Answer release is deliberately human-only: the existing viewer-scoped AgentCard
response route requires a signed-in human, permitted browser origin and fresh
team authority; paired credentials and delegated agent contexts are refused even
when their actor is a user. No general card-response, disclosure or approval MCP verb is
introduced. Assistants can configure the manager-owned target and ask the bounded
question; they cannot manufacture a colleague's intentional release.

The durable binding includes the endpoint, stream, exact recipient and inbound
message, current conversation/send fence and role configuration revision.
Grantor, monitor and answerer UOA reads are prepared before locks and revalidated
with the same receipts under the canonical Clients locks. Current team access,
manager grant, role, channel availability and agent binding must still stand.
The email role/target UI writer uses the current signed-in manager's prepared
authority under the same endpoint lock, as its assistant mirror does.
Unavailability is retryable and grants nothing. Newer customer input or another
receipt-changing decision invalidates the old question; old cards remain as
history and a current customer wake may ask a fresh question.

Sharing explicitly authorizes the agent to use the submitted answer in its reply
to the named customer without another Send; the card states that before the action.
It atomically claims the card, writes an internal Clients note and queues
the existing `comms.agent.wake` with the exact question ID. The question is
durably bound to the server-created answer kickoff message. Only its first fresh
`clients.reply` run, matched through its stored trigger, can use that authority;
ordinary or resumed runs, a copied pointer, a generic receipt and Share-style
model cards cannot borrow it. Its fresh customer-purpose run reads the note
with a new `clients_read` receipt and answers through `clients_reply`. It does
not resume the original document/tool checkpoint or import project history.
Original protected provenance stays on that run and the question card's
destination-relative basis; only the intentionally submitted answer is released.
Any arbitrary private/project source read by the answering run still requires
disclosure approval. A matching open question blocks premature replies; its post
and answer advance the normal send fence. Thread serialization retains a quick
answer behind the original turn, and the existing durable send claims, role,
customer-purpose boundary, reply limits and SMTP receipts remain authoritative.
The model's rerendered kickoff names this validated narrow answer scope. Ordinary
Draft wakes retain human Send guidance. Sharing confirms **answer shared / agent
resuming**, never email delivery. The permission covers only this original
customer message while its role/target and receipt fences remain current; a
new customer request or takeover invalidates it. Replay uses the same durable
send key and cannot emit a second email.

This adds no trigger engine: Clients-owned Inbox intake remains the customer
wake. A generic selected Inbox reader still suppresses that Clients wake. See
[focused verification](../testing/clients-questions.md).
### Clients draft review in the conversation

Frozen review preserves the selected-email coverage and authorized attachments together. A failed full reread hides the retained reply context as well as the email body and attachments.

The Inbox conversation's **Review** action opens the canonical frozen email
form in the shared dialog, using its one heading. Reading that proposal does not require membership
of the agent's activity room and never enrolls the reader there. The projection
resolves only the current waiting run's approval, checks that its frozen
Clients receipt belongs to this conversation, and applies the existing named
approver, selected-team, conversation and mailbox authority checks. Send and
Cancel still resolve the original approval; a missing or changed proposal
shows an unavailable state instead of opening an unrelated draft.

Frozen approvals and editable Clients email replies share `MailDraftForm`.
The dialog owns its heading. A failed full reread hides retained fields and
attachments; Send is disabled during loading or after failure, while Cancel
remains available without another model call.

Clients frozen proposals accept the same bounded `attachmentIds` selection as
the send tool. The full argument hash covers that selection. Preview reads
check each stored file through the normal selected-team attachment ACL, verify
its immutable bytes through the shared bounded mail file reader, and return
only authorized name/type/size and ordinary authenticated download paths. A
removed, unreadable, cross-team or missing file makes the proposal unavailable.
The shared attachment cards and viewer show those files inside the review form;
there is no separate upload or access grant. Attachment-free older preview
responses retain their original shape.

The local headless `test:e2e:connected-mail` journey includes sent-card recipient
visibility, adding recipients through Edit, and Inbox review with authorized
attachments, refused Send, explicit retry and Cancel at desktop and phone widths.
For a focused repeat, pass `--review-only` to the same command; it runs those
shared cases and saves separate `connected-mail-review` screenshots without
replacing the completed provider, attachment-send and navigation evidence.
The frozen preview regression combines selected-email coverage with authorized
attachments. A failed full reread hides retained source subjects and counts as
well as recipients, body and attachments; Send stays disabled while Cancel
remains available.

## Sender-grouped Clients inbox

Email senders have one row in the Clients Inbox and a chronological reader with
an Ask agent composer, explicit source-email selection and the shared reviewed
email approval cards. Exact reply receipts cover only the selected obligations;
individual conversation controls remain on their original surfaces. See
[the sender inbox contract and verification](../testing/sender-inbox.md).

### Shared email review in Activity

A Clients email approval uses the existing frozen mail form once, with Send and
Cancel. Its agent preamble and generic technical approval notice are not repeated
above the form or after resolution/reload. Classification uses the exact approval
and its selected-team endpoint provider; non-email Clients keep their ordinary
approval and an unavailable provider cannot enable approval. Open conversation
uses the existing authorized Clients reader to show the full original email.
Frozen arguments, human approval authority and quiet Cancel lifecycle are unchanged.

The local Admin `test:e2e:clients-email-review` journey covers pending and resolved Activity review,
failed preview, structural non-email/unknown endpoints and the source doorway at desktop and phone widths.
Rendering regressions live in `clients-email-approval-review.test.tsx` (local `test:ui` only);
`test:clients-email` includes the render-free presentation contract.
