# Paired agents — lending an account to an outside program

Authoritative standard, written in the shape [`AGENTS.md`](../../AGENTS.md)
uses for the rest: `AGENTS.md` carries the one-line invariant and points here;
**this file is the rule**.

Nessie is an MCP **server** as well as a client. `/api/mcp/*` manages
connectors Nessie calls *out* to; this is the other direction — an outside
program (ChatGPT, Claude, Claude Code, Codex, any MCP client) calling *in* on
`POST /mcp`, holding a credential a person deliberately lent it. How a person
connects each client is in [connecting MCP clients](../connecting-mcp-clients.md).

## Account access for paired apps

In **Your settings › Security › Nessie MCP**, a person can turn on **Let
paired apps use my access** for their own existing and future connections.
Only their signed-in session can change the setting. Ordinary device-paired
credentials can then use their current permissions within the connected team.
Each operation checks the person's live role and access to the resource.

OAuth tokens retain the scopes issued to them, including any narrower scopes
requested on refresh. Tokens bound to a specific team resource keep their
existing grants. Eligible connections with effective `mail_read` can use the
person's supported private mailboxes under the account setting. Mail reads
recheck the credential, team, account setting and mailbox before returning data.
Switching inheritance off restores the original grants on the next call.
Revoking a connection ends that program's access.

## Coding conversation permissions

`coding_sessions_read` and `coding_sessions_execute` are separate opt-in scopes
in the existing Programs consent panel. A client must explicitly request each
one. All requested permissions are selected by default. Switching to individual
permissions starts with an empty list and offers Tick all and Clear all. OAuth requests with no
recognized scope keep the previous defaults; neither coding permission is added.
The additive enum migration changes no existing request or credential. Approval
cannot add an unrequested scope, and token refresh cannot widen the approved set.

Read permits only conversations and files the person may read. Execute permits
only work the person may operate, potentially changing files or running commands;
it does not imply unrestricted history access or the read scope. Scope consent
does not establish original-human continuity, source access, provider custody or
operation authority. Those are checked by the canonical operation on every call.
The consent labels and credential summaries keep read and execute independent.
The registered adapters and currently unbound production prerequisites are in
[coding-session tools](../plans/2026-11-07-t3-coding-sessions/mcp-tools.md).

The eight retained issuer/import MCP tools call the same canonical services as
the computer Sessions review panel. Read/list needs `coding_sessions_read`;
request/revoke needs `coding_sessions_execute`. Every call refreshes human and
selected-team admission. Results contain safe review metadata and reconciliation
IDs, never challenges, recipient details, nonces, keys or lease tokens. There is
no approval, verification or local-confirmation tool. In-house agents, including
the PA, require each exact protected tool grant and a live private requester;
the dispatcher re-reads that policy on every call. Human enrollment approval and
native source-owner confirmation remain separate affirmative actions.

Internal coding-session dispatch consumes the exact named operation grant and
the independently selected read/execute grant from protected `Agent.toolPolicy`.
Both have real registry Access entries and are never callable blanket tools.
Consumption shares the mutation transaction lock; source-held lease checks
perform an unlocked negative/liveness read of the same predicate. Every later
dispatch or pull consumes again, including when the boolean policy has no
intrinsic expiry. See the transaction grant ABI in the coding-session guide.

## The invariants

- **The credential is never an identity.** It names a human and every tool call
  runs as that human, against the same service functions the HTTP routes call.
  An agent therefore cannot reach anything its granting human could not reach by
  clicking. Scopes only ever narrow that reach; they never widen it. This is the
  same rule [`personal-assistant-tools.md`](personal-assistant-tools.md) states
  for the assistant's own tools, and a new tool that re-derives an access
  decision instead of calling the shared predicate is the way it gets broken.
- **Liveness is re-read on every call, never trusted from the token.**
  Revocation, expiry, `User.tokenVersion`, organisation membership and the live
  role are all checked per request in `verifyAgentAccessCredential`, so
  "sign me out everywhere", a demotion and a deactivation all land on the next
  call rather than at expiry. The team a tool call runs in is admitted per call
  too (`admitAgentTeam`), the way a team switch admits one: for a team bound to
  UnlikeOtherAI, UOA's live answer for that team's own identity, whose
  organisation and team roles replace anything stored; for a local team, the
  person's team and project membership. Leaving a team ends a connection's
  reach into it on the next call. Both credential verification and per-tool team
  admission use the API instance's `authorizeUoa` function, which resolves the
  captured assurance reference through that instance's encrypted custody. A
  successful connection or tool listing does not skip the per-tool check; missing
  custody stays unavailable, and revoked proof stays denied.
- **Publishing is a request, never a grant.** "Agents draft; only a human may
  publish" is enforced for in-house agents by refusing an `agent` actor
  outright (`api/src/routes/knowledge-base.ts`). A credential resolves as a
  `user`, so that refusal cannot catch it. `nessie_doc_publish` therefore opens
  the same `knowledge.page.publish` approval `kb_publish_request` opens, pinned
  by `requiredApproverUserId` to the person whose account it borrows.

  **There is deliberately no `documents_publish` scope, and adding one back is
  the defect this standard exists to prevent.** It was tried: a checkbox at
  pairing time saying "this agent may publish". It decided, once and for ninety
  days, a question this product asks per document everywhere else — and it
  decided it *before the document existed*, so the person ticking it could not
  know what they were agreeing to publish. Every standing grant in this product
  (`SendAuthorizationGrant`, `ScopeDisclosureGrant`) is per-agent-per-resource with a granter-chosen
  duration and a visible running count. A pairing-time tick is none of those.
- **An approval has exactly one asker.** `ApprovalRequest.agentId` and
  `agentAccessCredentialId` are a one-of, enforced by a CHECK. A credential
  request sets `requesterId` to the **credential** id, never the human it acts
  as: `resolveApprovalRequest` refuses a requester who answers their own
  request, so naming the human would make the one person entitled to decide the
  one person who cannot. `api/test/mcp-publish-approval.test.ts` pins that.
- **Attribution rides the actor context, not each tool.** The verifier puts
  `agentCredentialId` on `actionContext`; `emitAuditEvent` stamps it into
  metadata for every event. A marker each tool has to remember is a marker the
  next tool forgets — which is exactly how document writes ended up carrying
  `via` while board writes carried nothing.
- **Pairing is an organisation's decision as well as a person's.** The
  `agents.pairing` key rides the one settings cascade
  ([`scoped-settings.md`](scoped-settings.md)) — organisation → team → person,
  absent means allowed — and is checked at **approval** time, not when the agent
  starts a device request, because nobody is signed in then. The `teamId` used
  to resolve it must be the same one the credential is minted with; resolving
  against one and minting against the other was a real bypass, caught in review.

  **Only the organisation level has a surface**
  (Admin › Security › Programs signed in as people,
  `/admin/security?tab=programs`, which writes the key locked whenever the
  answer is no). The cascade honours a team or personal row if one appears,
  but nothing writes them today — do not document those levels as something a
  team or a person can use until a surface exists.

  An owner sees every credential in the organisation on that same page and can
  revoke any of them. The personal list stays self-only: a credential list is a
  list of live footholds, not general reading.

## CRM records and fields

The bounded `nessie_clients_crm_*` tools adapt the Clients CRM application
services: catalogue, object schema and its write revisions alone; record
search/read/create/update and bulk upsert with its task read; field
define/edit/archive; object definition; relationship list/write/pending; native
timeline/context and note/interaction writes. Values follow each object's live
schema, including structured opening hours and custom fields. DeepCRM remains
the only durable record store.

These are bounded product operations under the credential's human authority,
as the other public Clients tools are. They are not an arbitrary DeepCRM MCP
proxy and do not impersonate a Nessie agent. The credential's identifier stays
audit attribution, never an invented DeepCRM agent identity. Internal agents
discover DeepCRM's native `mcp_crm_*` tools under their own agent/run provenance
and the canonical `clients_crm_read/record_write/schema_write` product actions
for typed fields and the Clients presentation. The latter use the same selected
human/team and exact own-source disclosure contract as the product service.
Canonical template/outreach/profile management uses the same one-use source
proof with its own server-resolved target and canonical input limits; templates
and settings do not require CRM configuration. Internal outreach additionally
discovers the selected team's channels and contact lists through shared domain
services. Native approval and customer Send remain separate human decisions.

Each tool resolves the admitted selected team's live Clients membership and
the canonical service rechecks the native CRM authority. The input cannot
override that team or choose another provider. Reads require `clients_read`;
writes require `clients_write` plus the human's normal record/schema rights.
Writes retain the live authority/schema/record revision checks. A failed or
redacted read cannot become a writable value. Product-record confirmation uses
`nessie_clients_crm_record_confirm`, with only a sealed actor/subject/scope/native
target-bound continuation and explicit `confirmed:true`; it accepts no raw tool
arguments or substituted request state. Current rights and exact native schema
remain required, and exact-create recovery retains the original attempt key.
Object definitions, relationships and journal entries have separate sealed
continuation families: `nessie_clients_crm_object_confirm`, `relation_confirm`
and `journal_confirm` call those exact canonical services. Tokens cannot be
interchanged between families or applied to another record. All are public
human decisions, with current rights and native checks; internal PAs gain no
confirmation or approval action.

`nessie_clients_crm_decision_list/get/answer` reaches only the existing native
`deepcrm.tool.continue` approval family. It reuses canonical selected-team
visibility, current human UOA standing and decision/effect services. Native
confirmation belongs to its original person; approval requires a different
human with the native required admin/owner role. Device-grant attribution stays
on the actor, never an invented agent identity. Generic `tool.invoke`, document
publication and customer-send approvals are not exposed by these tools; their
separate human-decision boundaries remain. Internal PAs cannot self-approve.

An explicitly confirmed public profile advance can answer only the existing
reviewed setup's native confirmation through canonical `profile.advance`, with
current admin rights, setup owner/subject, proposal/schema and native checks.
Its internal PA counterpart still cannot accept a native continuation itself.
The schema and fields screens remain their owning UI surfaces.

`nessie_clients_task_search/list/get/people/create/change` mirrors Clients →
Tasks and the record's Follow-ups doorway. These are Nessie operational Tasks,
not duplicate CRM tasks. The canonical service validates the CRM reference and
current assignee, preserves reminder lead time/history and refuses closed tasks.
Create takes a stable caller-generated `requestId` for exact retry. A public
credential's existing token origin cannot start another agent's ticket work.

`nessie_clients_crm_watch_targets_get/watch_get/watch_save` mirrors the record's
eye control. It reads and changes only the granting person's own preference,
with expected revision, current schema/authority and existing target checks.
It grants no agent access. Disabling during an outage uses the same canonical
path. These follow-up/watch reads require `clients_read`, changes `clients_write`.

The focused `@nessie/api test:mcp-crm` Turbo gate covers the actual MCP SDK and
the canonical record service against PostgreSQL, with the native provider
boundary controlled. The separate live photo journey and its UI/native MCP
readback remain [manual acceptance](../testing/clients-mcp-photo.md).

## Website tools while the person is offline

The separately approved `website_tools` scope exposes the registered Site Agent's
nine native WebMCP page tools as `nessie_site_<page-tool-name>`. `nessie_site_tools_describe`
returns their shared argument schemas; `nessie_site_session_list` lists active hosted
browsers the approving person may control in the selected team. The Programs approval lists it when requested. It can read and operate a signed-in
website, including destructive page actions, but grants neither a browser nor a login.

Open the hosted browser through the existing Browser surface or an agent's
`browser_open` tool and its explicit browser grant. An agent can do this in a
scheduled run without the person's local browser. The MCP adapter drives only a
session the approving person could control in that same team; observable team
sessions do not become controllable. A human control lease pauses MCP input.
Expired sessions must be opened again through the existing browser lifecycle.
The adapter does not provision a second browser or copy cookies.

Each call names the installation's public id and browser session id. It rechecks
registration, opt-in, agent access and browser authority under the existing control
lock, attaches only the owner's selected tab, and invokes a fixed SDK entry point
on the installation's exact origin. No caller-provided JavaScript, selector, CDP
method, provider URL or browser credential is accepted. Disconnected or ambiguous
writes return an unknown outcome without automatic replay. `page_inspect` discovers
custom page capabilities; `page_tool_execute` runs their observed ref and fingerprint
through the same SDK authorization and validation used by WebMCP. Screenshot bytes
remain a chat-only preview and are absent from both WebMCP and these MCP tools.

The business MCP endpoints supplied by a host remain independently scoped server
APIs, suitable for scheduled reads without any browser. Hosted page tools complement
them when the operation is an actual page control rather than a server capability.

## Two ways in, one decision

A program reaches the same decision by one of two standard grants, and both
are recorded in `AgentAuthorizationRequest` (`grant`) and decided by the one
`decideAgentAuthorization`, under the one set of preconditions
(`resolveAgentApprovalTenant`: the pairing switch, an active project and team,
an SSO identity for document scopes). A rule added to one grant and not the
other is a bypass.

### OAuth 2.1 authorization code with PKCE — ChatGPT, Claude, Claude Code

These clients can open a browser and speak only the MCP authorization profile;
none of them can be handed a pasted bearer token. So Nessie runs the
authorization server the profile describes, at the API origin:

1. Discovery. The 401 from `POST /mcp` names
   `/.well-known/oauth-protected-resource` (also served at
   `/.well-known/oauth-protected-resource/mcp`), whose `authorization_servers`
   is this origin; `/.well-known/oauth-authorization-server` (RFC 8414) names
   the endpoints below, `S256` as the only PKCE method, and
   `authorization_response_iss_parameter_supported`.
2. `POST /mcp/oauth/register` — Dynamic Client Registration (RFC 7591). Open,
   because it grants nothing: it pins the redirect URIs a code may go to. Each
   must be `https`, or `http` on a loopback host; anything else is refused.
   A client that asks for `client_secret_basic`/`client_secret_post` (or names
   no method, RFC 7591's default) gets a secret and must present it.
3. `GET /mcp/oauth/authorize`. The client and the exact redirect URI are
   checked **before anything is sent to that URI** — an unknown client or an
   unregistered URI gets an error page of ours, never a redirect. A
   well-formed request (`response_type=code`, an S256 `code_challenge`, a
   `resource` naming this server if one is sent) is recorded and the browser
   goes to `/settings/security?authorize=<request>`.
4. The person decides on the Programs page, on the same panel a device
   pairing uses, which also names the redirect **host** — the program's name is
   whatever it calls itself; the host is the one thing it cannot simply claim.
   Allow or Don't allow, the browser returns to the client's redirect URI with
   the code or `access_denied`, its `state`, and `iss`.
5. `POST /mcp/oauth/token`, form-encoded. `authorization_code` checks the
   client, the redirect URI, the PKCE verifier and the `resource`, and claims
   the code atomically; a code presented a second time **revokes** the
   credential it produced (OAuth 2.1 §4.1.3). `refresh_token` replaces both
   tokens in one conditional write and re-reads the holder's liveness, so a
   refresh token works exactly once and a revoked person's client stops at its
   next refresh.
6. `POST /mcp/oauth/revoke` (RFC 7009) ends the whole credential from either
   token, as the person's own Revoke does.

An OAuth credential is one `AgentAccessCredential` row like any other —
listed, revocable, audited the same way — whose access token lives an hour
(`accessExpiresAt`) beside a rotating `nagr1_` refresh token. Neither token works
after `expiresAt`. A `nagr1_` token is never a bearer: the global hook only
recognises `nag1_`.

### Lasting connections

A refreshing connection (every OAuth client, and a device-grant client that
asked for `refresh: true`) lasts until it is revoked or goes 90 days unused,
following [the plan](../plans/2026-11-22-lasting-mcp-connections.md):

- **Grant, not sign-in.** Issuance asks UOA for an agent connection grant per
  team, from the approver's live proof (`issueAgentConnectionGrant`, request id
  derived from the approval and team so a retried redemption recovers the same
  grant). Its handle is sealed as a `uoa_assurance_credentials` row of kind
  `agent_grant`; the credential's `uoaIdentity` names that row, so everything
  the program starts signs through the one custody resolver as
  `agent_grant` instead of `assurance_ref`. UOA admits that only for token
  exchange and organisation reads, never where a person must be present.
- **Only its own use keeps it alive.** Each MCP call and refresh renews the
  grant with `touch: true` (`readDelegatedCredentialAuthority` with `grant`),
  reads the person's current role from the answer, and slides `expiresAt`
  forward to UOA's deadline, never back. A call in one of the connection's
  further teams renews that team's own grant the same way (`admitAgentTeam`),
  so each team's idle clock follows its own use. The grant handle exists only
  sealed; the row's `assuranceId` names the UOA request.
- **Replay ends it.** Every rotated refresh token is kept in
  `agent_refresh_token_retirements`. Within 120 seconds a retired token gets
  the same successor back (sealed under `agent.refresh.successor`); later it
  revokes the connection and its grants (`refresh-replay.ts`). Refresh is
  serialised per credential with a row lock.
- **Revoke ends the grants.** The person's Revoke, RFC 7009 revocation and a
  replayed authorization code also revoke every UOA grant the credential held
  (`endAgentCredentialGrants`).
- **No grant, old rules.** Where UOA refuses a grant, or a deployment has no
  UOA settings or `NESSIE_API_PUBLIC_URL`, the credential stays bound to the
  approver's sign-in deadline as before; so does a device-grant client that
  did not ask for refresh. The consent panel says which (`lastsWhileUsed`).

A signed-out person who follows a consent link signs in and lands back on it
(`admin/src/navigation/sign-in-continuation.ts`). Only these program links
survive sign-in; every other signed-out arrival starts over, because it may be
the next person on the device signing in.

Registration and authorization write a row for anybody who calls them; rate
limits bound how fast (`agentClientRegistrationIp` for registration), and the
hourly `api-maintenance:expired-agent-authorizations` sweep bounds how long:
requests go a day after they lapse, and a client goes after thirty days only if
it never produced a credential — one that did is kept, because its refresh is
honoured for no other client.

Not built: Client ID Metadata Documents. ChatGPT and Claude both fall back to
registration when an authorization server does not advertise them.

### Replace the selected team’s avatar

When a person connects a program through OAuth or a device code that supports
refresh, the single-team approval offers **Replace the team avatar** unchecked.
The browser submits the selected team’s review proof only when the person ticks
it. Approval binds the proof to the request, person and exact local and UOA team.
Existing connections need a new approval. Revoking the connection withdraws
permission. Expanding it to **All my teams** also ends the upload grant.

The MCP **Team** section exposes `nessie_team_avatar_upload` through
`nessie_tool_run_write`. Supply standard Base64 in `contentBase64`, with up to
1 MiB of PNG, JPEG or WebP bytes. Nessie relays the image without storing it.
UOA checks live team admission and `teams.manage` and owns the image and replay
record. Each call signs a fresh, one-use proof for the exact avatar PUT. The
upload is never automatically replayed after a lost response. A caller can
retry with backoff, which makes a new attempt and signs a new proof.

Deploy UOA with the grant schema and avatar route from merge `9566327b`
before enabling this workflow. UOA admits this permission for the verified
`api.nessie.works` product and `https://api.nessie.works/mcp` resource.
Nessie requires the explicit permission
in the issuance response. Older UOA versions cannot create an upload-capable
connection. The [UOA avatar contract](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/9566327b/Docs/Auth/avatars.md#nessie-mcp-upload-consent-and-proof)
defines the authority boundary and HTTP responses.

Run the API `test:mcp-team-admission` suite for the browser approval route,
selected-team runner and signed multipart request. The runtime
`uoa-agent-grant.test.ts` suite checks grant issuance and recovery.
The admin `test:e2e:mail-programs` fixture exercises the shared OAuth and
device-code consent screen, including switching to **All my teams**.

### Several teams on one connection

Removing pre-consent credentials expires their outstanding action requests and retains
the credential ID on both expired and completed approvals. People reconnect from their program.

Choosing **All my teams** completes OAuth consent in the current team. UOA-backed
connections check live team access when the program makes a call. Mail access
covers only the mailboxes selected. To add mailboxes in another team, open
the program under **Your settings › Security › Nessie MCP** in that team.

For an explicitly selected set of teams, each further team is
recorded **only from a session in that team**: a team's UOA identity is proof
captured at a UOA sign-in to it, which bills that team and signs its model
calls, and one derived from another team's would be a locally minted identity.

1. Allow carries the chosen teams (`additionalTeams` on
   `POST /api/mcp/agent-access/authorization/decide`). The request stays
   `pending` with `pendingTeams` and mints no code; it is now this person's
   alone (`approvedByUserId`), and nobody else can read, continue or finish it.
2. The screen switches into each chosen team the way the team picker does and
   records it (`POST …/authorization/teams`), re-checking the approval
   preconditions in that team. A team it cannot open — UOA wants a fresh
   sign-in for it — can be skipped (`skip`), or the connection cancelled
   (`POST …/authorization/cancel`, which sends `access_denied`).
3. `POST …/authorization/finish` mints the code with the teams recorded so far;
   the screen returns to the team the person started in and the browser goes
   back to the program. The code exchange copies the recorded teams onto the
   credential (`AgentAccessCredentialTeam`).

A switch remounts the admin, so the screen keeps nothing of its own: after each
remount it finds the approval again (`GET …/authorization/in-progress`, within
the request's ten minutes) and decides the next step from the server's record
(`authorization-team-steps.ts`).

On a multi-team connection, `nessie_team_list` names the teams whose access
can be verified. If one team's identity service times out, other verified
teams remain available. If none can be verified during an outage, retry the call.
Pass a required `teamId` on a runner call or as a direct tool argument. Each
call runs in the selected team. Section discovery is available across the
connection. The device grant pairs from a single team.

### RFC 8628 device authorization grant — CLI agents with no browser

A CLI agent controls no browser and can host no callback URL, so the
authorization-code redirect is unavailable to it.

1. `POST /mcp/auth/device` → `{ device_code, user_code, verification_uri,
   verification_uri_complete, interval, expires_in }`.
2. The human opens the URI while signed in, sees **which agent, as whom, until
   when, and what it will be able to do**, and allows or refuses.
3. `POST /mcp/auth/token`, polled, honouring `authorization_pending` /
   `slow_down` / `expired_token` / `access_denied` → the `nag1_` credential.
   Without `refresh` it lives until the approver's sign-in ends and has no
   refresh token. A client that started with `"refresh": true` also gets a
   `refresh_token` and `expires_in` (one hour), and refreshes at the same route
   with `{ "grantType": "refresh_token", "refreshToken": "…" }`; its connection
   lasts while used (see Lasting connections).

The device endpoints take JSON (the agent names itself), which RFC 8628's form
does not, so they are advertised under `x-nessie-device-authorization` in the
protected-resource document rather than in the standard metadata.

## Clients

- [Newsletter signup forms](newsletter.md#signup-forms-over-mcp) and
  [contact forms](contact-forms.md#mcp) use the selected team's form editor
  permissions. Resending a signup confirmation requires `clients_send`.

Three scopes reach Clients: `clients_read` (the inbox, contacts, contact
lists, newsletters and contact forms), `clients_write` (notes, taking,
assigning and closing conversations, contact lists, preparing newsletters) and
`clients_send` (a reply, a first email or a first text — anything a customer
receives). Each tool calls the function the Clients route calls; the
conversation note, claim and update routes and tools share
`services/comms/conversation-changes.ts`.

- **`clients_send` allows customer messages.** It is
  a standing permission, unlike publishing, because the product owner decided that
  a program may answer customers for a person who allows it; the person can
  leave it off and keep every send to themselves. A send needs everything the
  person's own Send needs — the conversation assigned to them, a responder
  grant, the reply to the customer's latest message, the revisions they read —
  and leaves a `comms.customer_message.sent` audit entry carrying the
  credential, because the message itself is authored as the person.
- **A program is never Meta's human agent.** Its Facebook and Instagram
  replies keep the standard 24-hour window (`McpClientsRuntime`), as Nessie's
  own agents do ([`clients-meta-channels.md`](clients-meta-channels.md)).
  Reading tells a customer nothing: no read receipt, no typing bubble, and a
  program's read does not mark the conversation read for the person.
- **Newsletter** tools draft emails, start them from Nessie's designs, keep the
  team's brand, configure follow-up, review audiences and read delivery. Test send, Send, Schedule, Resend and Resume require
  `clients_send` and the same authority as in Clients › Newsletter.
  See the [paired newsletter tools](newsletter.md#paired-mcp-programs).
- [Clients conversations](clients-conversations.md#mcp) covers Inbox filters,
  sender history, linked tickets, message dispositions, resuming the channel agent,
  received files and images, and draft review.
- Channel services, outreach batches and message templates use the same
  selected-team services as their UI. `clients_read` discovers channels,
  definitions, batch reports, templates and service-request outcomes;
  `clients_write` configures services, prepares and reviews batches, changes
  wording and submits WhatsApp wording for provider approval. Batch Send and
  Resume require `clients_send` and the channel's current send authority.
  Send admits only the exact completed review revision. MCP cannot resolve a
  human approval card. Service setup cannot grant an app, browser or calendar
  connection; the existing writer validates each named resource.
- CRM business/location records and structured opening hours use canonical
  Clients product actions and DeepCRM's native MCP under the same selected UOA team. Nessie does not introduce
  a second CRM store or substitute a generic note for typed hours. Photo
  interpretation belongs to the model; see the [photo journey](../testing/clients-mcp-photo.md).
- Paired clients can review and act on [message CRM suggestions](clients-crm-message-suggestions.md#mcp)
  and run [Add contacts imports](comms-contact-lists.md#mcp), including file uploads.
  The person opens the provider address for Mailchimp or LinkedIn sign-in.
- Paired agents can manage [sales stages](clients-outbox.md#mcp), read the
  [Clients dashboard](clients-dashboard.md#mcp) and draft or import
  [saved replies](clients-saved-replies.md#mcp) in the selected team. A person publishes each saved reply.
- Which agents work a channel follows the channel page's Agents section and
  the agent's Access tab: `nessie_clients_channel_agents_list` (`clients_read`)
  reads a channel's agents, their roles and instructions;
  `nessie_clients_channel_agent_set` (`clients_write`) adds an agent or changes
  its role (`read`, `on_request`, `draft`, `auto`) or instructions;
  `nessie_clients_channel_agent_remove` (`clients_write`) takes it off; and
  `nessie_agent_clients_channels_list` (`clients_read`) lists the channels one
  agent is on. Only the channel's manager may read or change its agents.
- Clients channel tools read sync health and permissions with `clients_read`.
  People who can see a channel can also read its agent activity. `clients_write`
  covers email enrollment, sync, access changes, handover and disconnection
  within the user's current channel authority. Each of these changes, and an
  agent set or removed, first prepares the person's live UOA authority
  (`withClientsPerson`), as the browser request does: the selected-team MCP
  actor is rebuilt without it, and a change that saves its authorizer (the
  channel monitor, an agent's grantor) otherwise read as not found. Agent
  candidates count the person's own team agents only once UOA confirms their
  membership (`uoaMembershipVerified`). Provider
  consent and mailbox passwords stay with the person.
  [Channel management](clients-mailbox-enrollment.md#mcp), [Meta and channel agents](clients-meta-channels.md#mcp), [mailbox sign-in](connected-mailboxes.md#mcp).
- Paired agents manage [SMS numbers and prepaid credit](../plans/clients-sms-implementation.md#running-an-sms-number-over-mcp)
  within the selected team. Setting aside or settling prepaid credits and
  [placing or transferring a call](voice-calling.md#phone-calls-over-mcp) require `clients_send`.
- [Telephone profile tools](voice-calling.md#telephone-profile-over-mcp) read or
  change the connected person’s number and visibility. The person enters the
  SMS code in Your settings › Profile.
- [Customer service tools](clients-services.md#mcp) manage a channel’s service
  definitions and read a conversation’s request outcomes.
- `nessie_clients_outbox_tracking_get` reads the team switch with `clients_read`.
  `nessie_clients_outbox_tracking_set` needs `clients_write` and team management access. Turning
  it off deletes recorded opens and retires outstanding pixels. `nessie_clients_outbox_message_tracking_set`
  requires `clients_write`, permission to edit the waiting email and its current revision.
- [Clients translation](clients-translation.md#mcp) covers team settings,
  personal language preferences, conversation overrides, message and draft
  translation, and contact language policy. Sending a translated reply
  requires `clients_send`.
- The [website chat tools](../plans/2026-10-16-website-chat/api.md#mcp) mirror Clients → Channels.
  Reads require `clients_read`. Creation and changes require `clients_write` and the same access as the page.
- [SMS number acquisition](../plans/clients-sms-implementation.md#sms-acquisition-over-mcp)
  lists the number, application and checkout tools and the authority each requires.
- `nessie_clients_outbox_list` (`clients_read`) reads one Clients › Outbox list
  for the selected team with the reviewed revision. `nessie_clients_outbox_email_senders_list`
  (`clients_read`) lists the mailboxes the caller can send from. Use
  `nessie_clients_outbox_email_update` (`clients_write`) to save From, To and Cc,
  then `nessie_clients_outbox_email_send` (`clients_send`) to send or schedule
  the reviewed revision. See [Outbox](clients-outbox.md#mcp) for the mailbox and draft checks.
- Paired tools list and filter People, assign identities, link records, and manage
  merges and suggestions under the People page's access rules. The CRM tools also
  read deleted records and soft-delete or restore them with the record editor's
  revision and confirmation checks. See [contact tools](comms-contacts.md#mcp)
  and [record lifecycle tools](clients-crm-records.md#mcp).
- `clients_read` also opens individual items and requests
  (`nessie_clients_outbox_item_get`, `nessie_clients_outbox_request_get`), reads
  `nessie_clients_outbox_summary`, and opens history with
  `nessie_clients_outbox_versions_list` and `nessie_clients_outbox_version_get`.
  With `clients_write`, use `nessie_clients_outbox_update` to save the draft,
  or `nessie_clients_outbox_send_back`, `nessie_clients_outbox_skip`,
  `nessie_clients_outbox_restore` and `nessie_clients_outbox_unschedule` to move it.
  `nessie_clients_outbox_followup_prepare` takes the latest customer message and
  conversation revisions. `nessie_clients_outbox_sms_send` uses `clients_send`.
- Use `nessie_clients_file_upload` with `clients_write` to upload a file for
  `nessie_clients_email_start` or `nessie_clients_reply_send`. Email-ready
  pictures also return Markdown, as does `nessie_clients_email_link_preview`.
  With `clients_read`, `nessie_clients_email_media_check` shows what a person's
  Outbox Send would share. Sending over MCP requires an active link for each
  document. A person can share it in Documents or send it from the Outbox.
- MCP reaches everything a person does in Clients. A few steps stay with the
  person, and a tool that leads to one returns the address they open: the
  consent click on a provider’s own page (Google, Microsoft, Meta, Mailchimp,
  LinkedIn); typing a password or secret, which never passes through a tool
  argument; paying for an SMS number and the carrier’s identity check;
  creating a public document link; answering an approval card that is
  human-only; publishing a Knowledge page, saved replies included; hiring
  a Nessie recruit; and deciding who else may use a mailbox or number of
  yours (agents with access, sharing it with the team, transferring it), with
  disconnecting a personal or shared mailbox; taking a Clients-only address as
  a private mailbox; and setting up a WhatsApp number, which happens in Meta's
  own sign-up window. A personal WhatsApp or mobile
  number's conversations are its owner's alone and are not shown to a
  program. A program’s read never sends a read receipt or a typing
  indicator.
- Email signatures use `nessie_clients_signature_get`, `nessie_clients_signature_values_get`
  and `nessie_clients_signature_address_get` with `clients_read`. With
  `clients_write`, use `nessie_clients_signature_template_set`,
  `nessie_clients_signature_field_create`, `nessie_clients_signature_field_update`,
  `nessie_clients_signature_field_delete`, `nessie_clients_signature_values_set`,
  `nessie_clients_signature_picture_upload` and `nessie_clients_signature_address_set`.
  The [email signature standard](email-signatures.md#paired-mcp-tools) covers
  who can change each setting and how to preview an address.

## Agents

Two scopes reach the team's agents. `agents_read` lists the agents the person
can see, reads one with its instructions and settings, and reads the team
around it, its skills, memory switch, conversations, triggers, tools and
computers. `agents_write` creates an agent, changes everything its pages
change for an agent the person may edit, and gives agents sub-agents.

- **`agents_write` permits changes to agents.** An
  agent a program creates spends the team's credits when it runs and acts on
  the team's work. A client that names no scope is offered both.
- **Each tool calls the function the person's own screen calls**
  (`api/src/mcp/tools/agents.ts`). `nessie_agent_create` and
  `nessie_agent_update` call `createAgentForPerson` and `updateAgentForPerson`
  (`api/src/services/agent-creation.ts`, `agent-configuration.ts`), which
  `POST /api/agents` and `PUT /api/agents/:agentId` call too. The sub-agent
  tools call the Sub-agents tab's services
  ([specialist teams](specialist-teams.md#ready-made-sub-agents)):
  `nessie_agent_team_get`, `nessie_agent_sub_agent_hire` (a ready-made one in
  one step), `nessie_agent_sub_agent_set` (an existing agent, with what it does
  and whether work may be handed to it) and `nessie_agent_sub_agent_remove`.
  So a created agent is owned by the person, an edit needs that person's edit
  authority over the agent, and connecting two agents needs it over both.
- **The call carries its own proof of the person's place in the team.** Request
  admission gives a session request a human-authority receipt that the agent
  services consume before a change. An MCP call has none, so each agent tool
  prepares one from the endpoint's own admission
  (`prepareActorHumanAuthority`) before it calls a service. Without it every
  edit is refused as an inactive membership.
- **For text inference, a program names the level**, as a person does
  ([model levels](inference-model-availability.md)), and `visibility` is
  required on create: a private agent can never be made the team's later.
- [Telephone voice tools](voice-calling.md#agent-telephone-voice-over-mcp) use
  `agents_read` to read the catalogue and the agent’s choice and `agents_write`
  to change it. The Personal Assistant follows the same organisation admin
  check as its Settings page.
- **The rest of the agent's pages** (`api/src/mcp/tools/agent-access.ts`,
  `agent-settings.ts`, `agent-triggers.ts`), each over the function its
  route calls:
  - `nessie_agent_update` also takes the About tab's reasoning effort, working
    context, call voice, to-dos switch (an organisation owner's or admin's) and
    default run credit cap, which is advice to each run and never stops paid
    work. `nessie_agent_get` returns them with the fixed
    delegation mode and surface policy, the conversations the agent is in, and
    `coreDocuments`: the `AGENTS.md` and `personality.md` page ids.
  - **Instruction files go through the docs tools.** `nessie_doc_get` marks
    one with `agentInstructions`; `nessie_doc_source_update` saves a new
    version and `nessie_doc_update` changes its summary. Both ask
    `agentCoreDocumentEditRefusal`, the page PATCH's own check (a person with
    the agent page's edit authority), with the call's prepared proof of the
    person's place in the team, and keep the fixed Markdown filename
    (`AGENT_CORE_FILENAME_REQUIRED`, `AGENT_CORE_FILE_REQUIRED`). Notebook
    write access alone is never enough.
  - Skills (`nessie_agent_skills_get` / `_set`, saved against the policy's
    revision) and the memory switch (`nessie_agent_memory_get` / `_set`).
  - Team conversations: `nessie_agent_channels_list`,
    `nessie_agent_channel_add` and `nessie_agent_channel_remove` call
    `bindAgentToChannelAsPerson` / `unbindAgentFromChannelAsPerson`
    (`api/src/services/agent-channel-bindings.ts`), the bindings routes'
    functions: an organisation owner's or admin's, never a DM or a system
    conversation, and placing an agent does not make the person a member.
  - Triggers: `nessie_agent_triggers_list`, `nessie_agent_trigger_create`,
    `_update` and `_delete` call `api/src/services/agent-trigger-writes.ts`,
    which `POST /api/agents/:agentId/triggers` and `PUT` / `DELETE
    /api/triggers/:triggerId` call. A schedule captures the person as its
    launch origin, as it does from the page. A webhook's signing secret is
    typed by a person in Nessie and is never a tool input.
  - Reach: `nessie_agent_access_get` / `_set` switch ordinary tools through
    the agent PUT (whoever may edit the agent), and explicit grants and the
    cloud browser through `setAgentExplicitToolGrantsAsPerson`
    (`api/src/services/agent-tool-grants.ts`, the Access tab's batch PATCH:
    organisation owner or admin, all or nothing, a computer's own tools
    refused). `nessie_agent_computers_list` and
    `nessie_agent_computer_access_set` read and change a computer's agents
    through `applyExecutorAgentAccessChange`, the computer page's sequence.
  - **Granting reach is a person's act.** `nessie_agent_access_set` and
    `nessie_agent_computer_access_set` refuse an actor that is not a person
    (`PERSON_REQUIRED`) before anything is read. A paired program acts as
    the person who lent it `agents_write`, under that person's own standing.
- **What stays with a person in the browser:** an agent's portrait,
  transferring it and deleting it, its mailbox and app connection grants, the
  research service's grant, a ticket trigger's standing machine access, and a
  webhook's signing secret. The ordinary agent list and editor are for team and
  personal agents. Hiring a [recruit](nessie-recruits.md) from the Agent Store
  stays a person's act too.
- A refusal comes back as a tool result with the service's own code and words
  (`agentsCall`), so a program can read why and say so.
- **A platform superuser's connection also reaches agent templates**
  ([agent templates](agent-templates.md#from-a-connected-program)):
  `nessie_agent_template_list` and `nessie_agent_template_get` under
  `agents_read`, `nessie_agent_template_save` and
  `nessie_agent_template_check` under `agents_write`. Each re-reads
  `User.superAdmin`; anybody else is refused with `SUPERUSER_REQUIRED`. A
  save writes a working copy and starts its safety check. Publishing has no
  tool: it is a person's press in the admin. The consent screen tells a
  superuser that Create and change agents covers this too.
- **`nessie_agent_package_export`** (`agents_read`) returns one of the team's
  own agents, with the sub-agents it hands work to, as a package: the
  function behind **Download as a package** on the agent's page, for whoever
  may publish that agent. It holds no memory, conversation, record or
  credential; pictures and skill files travel only in the ZIP
  ([agent templates](agent-templates.md#exporting-an-agent)).

`api/test/mcp-agent-tools-db.test.ts` drives the eight tools through an MCP
client against Postgres; the focused gate is `test:sub-agent-templates`
([focused gates](../testing/focused-gates.md)).
`api/test/mcp-agent-edit-tools.test.ts` holds the editing tools to their
section, scopes, person-only grants and shared refusals, and
`api/test/mcp-agent-edit-tools-db.test.ts` edits settings and instruction
files against Postgres; the focused gate is `test:agent-mcp-edit`.

## Mail

See the [mailbox MCP contract](connected-mailboxes/mcp.md) for the separate
Mail section, per-program mailbox selection, search coverage and read limits.

## Calendar

Two scopes reach the team calendar ([the team calendar](team-calendar.md)):
`calendar_read` sees the team's days as far as each person shows them and the
person's own working hours and time off; `calendar_write` changes the person's
own settings and schedules a meeting on their own calendar.

- **`calendar_write` can send invitations.** A
  meeting invites its guests: their calendar provider mails people who may be
  outside the team, at once.
- **One function each, the page's own.** `api/src/services/team-calendar.ts`
  holds the functions the Calendar page's routes call
  (`readTeamWeekForPerson`, `scheduleMeetingForPerson`) and the person's own
  settings, written through the audited writer the settings route uses
  (`writeScopedSettingView`). The tools call those as the person who
  approved the credential, so a program sees of each teammate exactly what
  that person shows the team, and never more than its person would on the
  page.
- **Reading** (`calendar_read`): `nessie_calendar_get` takes `from`, `to`
  (at most 31 days), `people` (user ids from its `roster`) and `freeMinutes`,
  which adds the times the people read are free together
  (`commonFreeTimeAnswer`, the page's own arithmetic). A person whose calendar
  is hidden, unreadable or not connected is named as unknown and never free.
  Events carrying the same `meeting` are one meeting on several calendars.
  `nessie_calendar_availability_get` reads the person's own time zone (the
  zone, the level that set it and whether it follows their device), working
  hours in that zone, time off and what the team sees.
- **Changing** (`calendar_write`): `nessie_calendar_working_hours_set`,
  `nessie_calendar_time_zone_set`, `nessie_calendar_time_off_add`,
  `nessie_calendar_time_off_remove` and `nessie_calendar_sharing_set` write
  only the person's own personal-level rows; there is no tool that changes
  anybody else's, as there is no control that does. Working hours are a week
  of `days` in the person's time zone; a `timeZone` given with them that
  differs becomes the person's zone, as the zone beside the hours on the page
  does. `nessie_calendar_time_zone_set` stores any zone the runtime knows in
  its canonical spelling and, like Settings › Profile, as chosen rather than
  following a device ([person settings](person-settings.md#time-zone)).
- **A meeting** (`calendar_write`, declared open-world):
  `nessie_calendar_meeting_create` puts one event on the person's own
  connected calendar and the provider invites the guests. Nobody else's
  calendar is written. A calendar that cannot take it is refused with the
  remedy (`reason`: `not_connected`, `needs_permission`,
  `needs_reauthorization`, `ambiguous`). A provider that does not confirm
  answers `outcome: "unknown"` and is never retried: the meeting may exist.

- **Calendars kept in Nessie** ([the standard](nessie-calendars.md)) take
  the same two scopes: `nessie_calendar_list` reads which calendars the
  person may read and which of their own accounts hold a calendar, and `nessie_calendar_create`, `_rename`, `_remove`,
  `nessie_calendar_event_create`, `_event_update` and `_event_remove` change
  them, by the `/api/calendars` routes' own functions. Nothing is sent to
  anybody for these events, so only the meeting tool is open-world.

`api/test/mcp-calendar-tools-db.test.ts` drives the eight tools through an MCP
client against Postgres with recorded provider answers, and holds every
calendar tool to its scope; `api/test/nessie-calendars-db.test.ts` covers the
Nessie calendar tools. Both run in the
`test:family-calendar` gate
([focused gates](../testing/focused-gates/family-calendar.md)).

## Finance

`finance_read` and `finance_write` reach the selected team's live Finance
through the `finance` section; the inventory, classes and checks are in
[Finance through MCP](../testing/finance-mcp.md).

- A program must request each Finance scope by name. A person can grant either scope in consent.
  Omitting scopes or enabling access inheritance grants neither Finance permission.
- **A scope adds nothing to the person.** Each call runs the Finance route's
  own service as the person who approved the credential, and still needs their
  selected-team membership and exact Finance Access rule.
  `requireFinanceHumanAccess` and `prepareFinanceNativeAccess` read the live
  credential row, so revocation, expiry or a removed scope ends reach at once.
  An in-house agent, tool or delegation carrying a credential id is not a paired
  person and is refused.
- **A program prepares; the person posts.** `finance-intents.ts` classifies every
  command. Recording money, importing or signing off statements, supplier bills,
  every legal, settlement and numbering change, delivery, PDFs and books
  ownership answer with a navigation handoff. The services refuse those effects
  for a paired actor themselves: `saveFinanceCash`, `saveFinancePayable` and books.
  Every non-view admission refuses a program unless that writer declares
  `pairedPreparation`, which only cash preparation writers may, so a new writer
  is closed to programs until somebody decides otherwise.
- **Evidence, then a last check.** An answer is committed to the audit chain
  before release, and its resources, sources, credential, scopes, team and person
  are then proved again. A saved change that no longer passes keeps its receipt
  for a later admitted read.

A paired program receives Finance as the person's own program, like mail and
documents: it enters no Nessie room or agent context, so the in-house
`ConsumedSourceSink` rules for native Finance are unchanged and still refuse
agent output without a consumed source.

## Tool sections

A connected app sees seven tools in `tools/list`.

1. Use `nessie_team_list` to find connected teams and `nessie_team_target` to get a team URL and the arguments to use with a fixed client URL.
2. Use `nessie_tool_section_list` to find a section and see its tool names and
   titles.
3. Use `nessie_tool_section_get` with a `section` id or a `tools` list of names.
   It returns each tool's description, effect and JSON input schema.
4. Call `nessie_tool_run_read`, `nessie_tool_run_write` or `nessie_tool_run_delete`
   according to the effect. Pass `{ name, arguments }` and put `teamId` beside
   those fields on a multi-team connection. A wrong-effect refusal names the
   runner to use.

The sections are Projects and tickets, Documents, Tables (when enabled),
Agents, Calendar, Coding sessions, Finance, Website, Mail, Clients · Inbox, Clients · Outbox and email,
Clients · People and CRM, Clients · Campaigns, Clients · Channels, and
Clients · Phone. Document sharing is in Documents.

Scripts can still call a section tool directly by name with `tools/call`.
Direct calls and runners use the same team, scope, access and result handling.
Section discovery gives schema information. Running a tool still requires
the scope it declares, including `clients_send` for customer messages,
newsletter sending, spending and calls.

## The tools

For boards and tickets, use `nessie_project_list` to find the `projectId`.

`nessie_task_search` (`boards_read`) calls the Search page's
`searchTasksForUser`, which runs `ticket_search`'s `searchProjectTasks`. Its
inputs mirror `TicketSearchFilters` (one `assignee` for a person or agent;
limit 25, at most 50); `TASK_SEARCH_EXCLUDED_FILTERS` names the ones it leaves
out, and a parity test fails on a filter that is neither. It returns compact
cards without description, custom fields or nulls; `nessie_task_get` reads the
full ticket. Its cursor is bound to the person, filters, projects and issuing
credential, and is refused (`CURSOR_INVALID`) for any other credential.

`documents` on `nessie_task_get` lists the linked pages the person may read
(`listTaskDocumentLinks`, `knowledge_page` view policy, `documents_read`). A
withheld link, including one whose page or folder access changed, is left out
and not counted; `documentsNotRead` says why when none could be read.

A paired app with `boards_write` can delete a native ticket by passing its
`taskId` to `nessie_task_delete` through the delete runner. Deletion removes
the ticket and its comments. Mirrored tickets are managed at their source.

`nessie_task_document_link_add` links an existing document or folder to a
ticket through the write runner. It needs both `boards_write` and
`documents_read`, and takes the route's `{ taskId, pageId }`. It follows
`POST /api/knowledge-base/tasks/:taskId/links` step for step: Projects section
admission in the selected team, the ticket read gate, the `knowledge_page`
`view` policy, the person's document viewer, the shared `addTaskDocumentLink`
command, then the `task.activity` event. The link and its one
`kb.page.ticket_linked` audit record name the person who approved the
credential; a retry adds neither again. When the ticket's project cannot read
the document, the answer is `copy_required` with a `personStep`: the person
makes the copy from the ticket's Documents in Nessie. That answer links,
copies, audits and announces nothing. Its one permitted write is the shared
command's own: it creates the project's Documents space, with its journal
entry, if the project has none. There is no MCP tool to remove a link and no
built-in agent tool for links; both wait until a use case asks for them.

Pass the project ID to `nessie_table_list` for the project’s own tables.
Use the returned key with `nessie_table_describe`, then `nessie_table_query`
to read rows. For a spreadsheet in a document folder, pass its page ID to
`nessie_sheet_describe`, then request cells with `nessie_sheet_read_range`.

`nessie_doc_create` without a `spaceId` writes to the person's own My Docs,
provisioned by `ensureMyDocsSpace` under the same policy as the admin's My Docs
route: spaces are created lazily, so an agent working for somebody who had
never opened Documents found nowhere to write. Every tool
declares an `effect` (`read`, `write` or `delete`), which becomes the MCP
`readOnlyHint` / `destructiveHint` annotations: ChatGPT asks before any tool
without `readOnlyHint`, so an undeclared read is presented as a write.
`api/test/mcp-oauth-rules.test.ts` holds every `_list`/`_get`/`_read`/`_export`
tool to `read`. Every tool also carries a `title`, a few words a person can
read where a client lists tools; Claude's directory refuses a server whose
tools have none, and the same test holds each to a short, unique, capitalised
phrase.

`POST /mcp` takes a body up to `MCP_REQUEST_MAX_BYTES`, the largest inline
attachment (`MCP_ATTACHMENT_MAX_BYTES`, 10 MiB) base64-encoded plus room for
the JSON-RPC around it; under Fastify's default 1 MiB every attachment over
about 750 KB was a 413. `api/test/mcp-request-size.test.ts` keeps the route and
the nessie.works proxy above that ceiling.

`GET` and `DELETE /mcp` answer 405: the transport is stateless and keeps no
stream or session, which is the Streamable HTTP specification's answer to both.

### Finding documents and reading their history

`nessie_doc_search`, `nessie_doc_versions` and `nessie_doc_get` with a
`versionId` use `documents_read` and the same search, page admission and
version check as the Documents routes; see
[document search and history](document-search-and-history.md).

### Document sharing

- `nessie_doc_public_link_get` and `nessie_doc_public_link_list` use
  `documents_read`. The first reads a document the person can open. The second
  lists the selected team's unrevoked links for an organisation owner or admin.
- `nessie_doc_public_link_revoke` uses `documents_write` and revokes a link
  the person can manage as a document editor or organisation owner or admin.
- `nessie_doc_public_links_policy_get` and `nessie_doc_public_links_policy_set`
  use `documents_read` and `documents_write` respectively. The same owner or
  admin authority and locks apply as in **Security › Document sharing**.

Create a link in the document's **Share** dialog or when sending a prepared
email from **Clients › Outbox**. See [document public links](document-public-links.md).

## Discovery

What an agent can learn before it has an address, or before it connects, is
derived from one place: `NESSIE_MCP_SERVER` (`api/src/mcp/server-identity.ts`),
the identity `initialize` reports, and the origin the request came through.

- `GET /.well-known/ai-catalog.json` — the AI Catalog (MCP Server Cards,
  SEP-2127), naming the Server Card. The public site serves the same catalog
  for `nessie.works` as a static file.
- `GET /mcp/server-card` — the card: reverse-DNS name (`works.nessie/nessie`,
  the API host without `api.`, reversed), version, the streamable-HTTP URL and
  the protocol versions the SDK negotiates. Tools are never listed in it; a
  client reads them from the live server. Checked against the official schema,
  vendored unchanged in `api/test/fixtures/mcp-server-card.schema.json`.
- The protected-resource and authorization-server documents above;
  `resource_documentation` and `service_documentation` name
  `https://nessie.works/docs/connect`.
- `GET /.well-known/openai-apps-challenge` — the plain-text token OpenAI's
  plugin portal asks a publisher to serve, from `NESSIE_OPENAI_APPS_CHALLENGE`;
  404 while unset.
- `nessie.works/llms.txt`, and the official MCP Registry entry
  `works.nessie/nessie`, whose domain proof is
  `nessie.works/.well-known/mcp-registry-auth`. Publishing it, and the
  directory submissions, are in
  [MCP directory submissions](../mcp-directory-submissions.md).

**The short address.** `https://nessie.works/mcp` is the same endpoint: the web
container proxies `/mcp`, `/mcp/server-card` and both protected-resource paths
to `nessie-api`, and the API, finding the request came in on an origin listed
in `NESSIE_MCP_ALIAS_ORIGINS`, names that origin back as the resource, in the
metadata and in the 401 challenge, and accepts `<alias>/mcp` as the RFC 8707
`resource` at sign-in (`resolveMcpResourceOrigin`, `mcpResourceOrigins` in
`api/src/lib/public-origin.ts`). Signing in stays at the API origin. It is a
proxy and not a redirect because a client refuses protected-resource metadata
naming any address but the one it was given (RFC 9728 §3.3; the TypeScript
SDK's `checkResourceAllowed`). Only listed origins are ever named back, read
from the trust-proxy-scoped host, so a forged `Host` chooses between
configured origins of this same server and nothing else.

## The surface

- `/settings/security`, its **Programs signed in as you** section — a
  person's own. Leads with what a paired agent *is* and names the products
  (Claude Code, Codex); the code entry is the fallback path, because most
  arrivals come through `verification_uri_complete` with the code already in
  the query, which the section reads and strips. Each program opens
  `/settings/security/programs/:id`.

  `verification_uri` is the admin origin's `/settings/security`, and
  `verification_uri_complete` is `/settings/security?code=<user_code>`
  (`api/src/routes/mcp-agent-auth.ts`); an OAuth sign-in arrives as
  `/settings/security?authorize=<request>` (`api/src/routes/mcp-agent-oauth.ts`),
  and the same section ends with how to connect ChatGPT, Claude and Claude
  Code: the MCP address to copy and a link to `nessie.works/docs/connect`,
  which discovery's `resource_documentation` names. No older address forwards
  here: a URI an agent printed before the page moved no longer resolves, and
  that pairing is simply started again.
- `/admin/security?tab=programs` (**Programs signed in as people**) — the
  same Nessie MCP tab everybody has, where an owner or organisation admin
  sees, under their own programs, every credential in the organisation, whose
  account each borrows, and the pairing switch (`OrganizationProgramsSection`);
  each opens `/admin/security/programs/:id`. There is no organisation copy of
  Security to switch to.

**Do not call either of these "agent access".** Four other surfaces in the admin
use "agent access" / "agents with access" to mean *which of Nessie's own agents
may reach this resource* — the knowledge space dialog, the mailbox panel, the
workflow-tool panel, the app detail view. This is the inverse, and the collision
is not theoretical: it is what made the page unreadable to the person who owns
the product. The vocabulary here is **pair**, **paired agent**, and
**Allow / Don't allow** — never "approve", which belongs to `ApprovalRequest`.

### Personal Security navigation

The device-code dialog uses the shared `CodeInput`: typing converts lowercase
letters to uppercase and advances one position; tapping a filled position
selects it for replacement. Backspace, Delete and native keyboard deletion
clear that position without moving later characters. Pasting a whole code
works from any position, with or without the separator. Mobile autofill may
deliver the whole code in one input event. The larger pairing fields fit in
two rows on a phone and one grouped row on a wider screen.

An incomplete code makes no authorization lookup. Allow and Don't allow appear
after a complete code resolves to a pending request, with the program and
permissions available to review. Invalid and expired codes show an error;
failed decisions preserve the code for retry. The shared dialog keeps the
decision buttons outside its scrolling body. Closing before a request is
loaded simply dismisses the dialog; it does not refuse an unknown request.

Run the local headless `@nessie/admin test:e2e:agent-pairing` journey for
desktop, tablet and phone typing, correction, paste, invalid-code recovery,
decision failure/retry, Allow and Don't allow. Add `--webkit` to exercise
WebKit. `NESSIE_PAIRING_ARTIFACTS_DIR` selects a durable screenshot directory;
`--before` captures the same states against the base revision. This fixture
uses the real Security entry point and controlled API responses; live client
redemption remains a separate check. A device request appears in Programs only
after its originating client redeems the approved device code before expiry.
The runner enables `NESSIE_AGENT_PAIRING_E2E_FIXTURE=1` for source aliases in
its own hot-reload server; ordinary production bundles keep their normal inputs.

The personal Security page owns Devices and Programs tabs, including its
`/admin/personal` mirror. Programs retains the self-only list and pairing
review; `?code=` and `?authorize=` select Programs before their consumed
intents open the device review or the OAuth consent Dialog, which share one
decision panel (`PairingDecision`). Each active tab has one bottom pager. Local password changes
use the shared Dialog from the Security header; SSO passwords remain with the
identity provider.

## OAuth credential issuance and recovery

Authorization-code exchange and refresh use the API instance's `authorizeUoa`,
which resolves captured UOA assurance through that instance's encrypted custody.
The unbound default cannot resolve a stored assurance reference. The token route
passes the same authority used by authenticated MCP requests; it never copies
UOA identity data into a second authority or bypasses live membership checks.

Code redemption, credential creation and additional-team grants commit in one
transaction. An unavailable authority returns OAuth `temporarily_unavailable`
with HTTP 503 and rolls back redemption so the same unexpired code can retry.
Denied access returns `invalid_grant`; expired codes require a fresh connection.
Refresh likewise preserves its token on temporary failure. Callback addresses
remain the client's registered URI, whether HTTPS or a same-device loopback.

Run `pnpm exec turbo run test:mcp-oauth --filter=@nessie/api --concurrency=2`
with an isolated migrated `DATABASE_URL` and `TZ=UTC`. The UOA route regression
covers hosted and loopback callbacks, issuance, refresh, outage recovery,
revocation, replay and concurrent exchanges without local membership copies.
