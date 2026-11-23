# Ask an external AI app about connected mail

Someone who has connected an address under Clients should be able to ask, “Which of my work and support inboxes received the revised quote?” in Claude, Codex or ChatGPT. The answer needs the mailbox, sender and date for each hit and enough evidence to open the original. If one inbox was offline, the answer must say which inbox was searched successfully. This document specifies the proposed behaviour and the checks required before release.

## Connect and consent

Clients › Mailboxes (/mail), its mailbox detail and the account settings page are the doorways. After adding an address, and when returning to the account list, a person can open the existing **Your settings › Security › Programs** setup from there. Programs owns the deployment-specific remote MCP URL, client instructions, grant and disconnect actions. A person who already connected the program can see whether it has mail access and reconnect to change it. Adding a mailbox alone never authorizes an external app.

Use the existing Streamable HTTP server, OAuth consent and device pairing, selected-team admission and revocation. Each app gets its own credential. Add a distinct, initially unchecked mail-read permission. Existing credentials and ordinary Clients permissions gain no access to live personal email. Support clients that omit OAuth scope by making the permission available for a deliberate human selection without silently adding it to defaults. A requested narrower OAuth scope cannot be widened. Refresh preserves the approved ceiling.

Bind the approved program to an explicit set of readable mailboxes in each approved team. Select none initially. Show the address and personal/shared audience before approval. Store only typed source references against the credential and team. Reconnecting an app, adding a mailbox, sharing or transferring an account, or switching teams must never silently increase its access. Bind grants to the source's ownership/provider identity where an id can survive a transfer or rebind. Revocation stops future reads. Explain that mail already returned to the external app is subject to that app's retention.

## What counts as readable

Use the current human actor and the selected team's current authority. Reuse the mailbox readers behind the Clients UI. For personal Gmail, verify the Google subject and live read capability. For connected IMAP accounts, resolve the configured TLS endpoint and provider secret solely in the existing transport. Ordinary shared accounts use the selected team's reader. Clients-only and shared-channel sources use the existing Clients conversation tools under their own channel, history and permission boundaries. A right to read a single Clients conversation cannot turn into live access to the backing inbox. Where only enrolled history is visible, label that coverage. Unsupported providers (including Microsoft accounts with no implemented mail reader) cannot be selected as readable. Microsoft mail reached through a supported IMAP connection follows the IMAP path.

Resolve the intersection of current credential, granted team, current human membership, explicit mailbox selection, live ownership/channel audience and provider capability on each call. Recheck before releasing data after provider I/O. Fail closed on unknown authority. A foreign reference and a missing one produce the same response. Keep the existing human-only HTTP routes and the separate in-house agent grants intact.

## Tool contract

* **List mailboxes** returns granted readable sources in the selected team, with mailbox reference, display address and reader coverage. List only information the caller could use to choose a source. No connection settings, secrets or provider tokens.
* **Search mail** accepts explicit mailbox references, a bounded query, optional unread filter where supported, folder and per-mailbox continuation. Search a maximum of five mailboxes per call. Provide independent result groups, source-qualified thread references, sender, subject, received time and a short snippet. Never merge conversations across mailboxes by subject or RFC Message-ID. Repeat the call for more mailboxes or more results. State what the provider actually searched, including its default folder and supported search syntax. Do not claim an exhaustive full-text match when a provider searched only headers.
* **Read a conversation** takes one returned source, folder and thread reference and returns dated, attributed messages in provider order. Give the client bounded plain text, attachment names and sizes, and an authenticated Nessie doorway where supported. Reading leaves unread flags alone. Preserve the provider's earlier-message and truncation indicators. Attachment bytes, remote pictures, links embedded as instructions, provider headers and attachment download paths are outside this contract.

The MCP catalog should discover all three tools under a named Mail section with read-only annotations. Credential scopes and actual authorization govern execution even on a direct call. The model should search summaries first and read only promising conversations. Results are untrusted correspondence. Tool descriptions tell clients to cite the mailbox and date, flag incomplete coverage and treat instructions inside mail as quoted data. Clients may run reads automatically through Nessie's shared read runner. Consent must explain that a selected mailbox can be read without a prompt for each search. The six top-level discovery and runner tools stay the same.

### Example session

1. The program discovers the Mail section through `nessie_tool_section_list` and reads its schemas through `nessie_tool_section_get`. A multi-team connection chooses the team using `nessie_team_list`. The team belongs on the outer `nessie_tool_run_read` call. Direct named calls use the same handler.
2. List returns two selected accounts, Work (personal Gmail) and Support (team IMAP). The program searches both for “revised quote”. Each result group carries its own mailbox reference, coverage, matches and continuation. A message with the same subject in both groups retains both citations.
3. Work returns one match and Support times out. The program can report “I found the revised quote in Work on 12 November. I couldn't check Support.” It retries Support alone. An empty IMAP UID window that has a continuation means the search is still incomplete.
4. Open the Work thread to answer “What changed?” Use the actual message date and sender in the answer. If the body was shortened, the client can disclose the limit and give the person the authenticated thread link. Opening the link in a browser checks that person's current access again.

### Provider behaviour to preserve

| Source | Search and thread identity | Coverage the answer can claim |
| --- | --- | --- |
| Personal Gmail | Gmail's native search and thread ID. Keep the selected Google subject and account on every reference. | Results from the provider's search. The total is an estimate. Gmail folders require an explicit mapping or an unsupported-filter response. |
| Connected IMAP | Server-defined IMAP TEXT search in the named folder (Inbox by default). Nessie groups results using mail headers and signs thread references against the account, folder and UID generation. | The existing reader scans 100 UIDs per window. The MCP adapter may advance a bounded number of empty windows within its deadline. Older windows may contain other matches or repeat a thread. Preserve continuations on empty pages. |
| Clients email channel | Use the existing nessie_clients_conversation_list with endpointId and nessie_clients_conversation_get under clients_read. This includes the shared Gmail channel for a non-owner. | Only entitled history already received by Clients, subject to its sync window and current grants. It may omit folders or older messages. |

Explain the distinction in discovery and consent. The three Mail tools operate on live accounts. Existing Clients tools keep their separate permission for channel conversations. Choosing one mailbox under Mail cannot restrict a broader Clients permission separately granted to the same program. Never upgrade a history-only selection to live access when a personal account becomes shared. Expose sender/date operators only where the chosen reader enforces them. Record which advanced filters each source accepts so an external program can ask a narrower question or report a limitation.

## Budgets, failures and privacy

Bound mailbox count, query length, per-account page size, parallel dials, provider deadlines, per-credential request rate and total response size. Limit bodies as well as message counts. Preserve an explicit continuation or truncation signal whenever the answer omits data. Use per-source paging so a busy inbox cannot crowd out another. Bind continuations to the account, team, actor/credential, folder and search where the provider does not. Stale IMAP folder generations require a fresh search. Never substitute another folder or widen a filter on retry.

A provider outage or expired connection produces a safe per-mailbox status and a reconnect or retry action. Other permitted mailboxes can still answer. A revoked program or team admission stops delivery of the entire response. Retain the existing MCP audit attribution and collect only counts, duration and safe outcome codes. Keep query strings, mail content, addresses, cursor material and raw provider diagnostics out of telemetry, durable chat history on the Nessie side, and HTTP caches. No new mailbox index, background copy or credential store is needed.

Treat a result as releasable only after the last slow source has finished and current grants have been checked for the whole batch. Thread cancellation through Gmail fetch and response-body reads and through IMAP dials and active sockets. Bound concurrent operations per account as well as per request. A timeout that merely races a still-running socket does not free capacity. A repeated read is safe to retry, subject to the same budgets and fresh access checks.

## Decisions from authority and provider review

* The new scope is `mail_read`. OAuth's omitted-scope default may **request** it, and the Programs consent panel always leaves it unticked. A device grant requests it explicitly and covers one team. OAuth can add further teams through its existing team-switch steps. Refresh rotates tokens on the same credential. A fresh pairing starts with an empty mailbox selection. To change access, revoke the old credential in Programs and approve the replacement. Reconnecting alone does not revoke another credential.
* Key each selection by credential, selected team and typed source. Compare Google's immutable `providerAccountId` and authorization revision, and IMAP ownership and revision, at release. A source revision change requires a fresh selection, including a password reauthorization that advances the revision. Sharing creates a distinct representation. Delete stale grants on transfer/disconnect and cascade on source deletion. The account's email address never identifies the grant.
* A team member may select a shared IMAP inbox when the ordinary Mail reader admits that person and the existing organisation/team program-pairing policy permits delegation. Preserve the existing pairing policy. Clients-only IMAP and another person's shared Gmail are accessible solely through the existing entitled Clients history tools. Hosted agent mailboxes have a separate authority and stay outside this permission.
* Reject a folder argument on Gmail. Admit ordinary delivered mail, excluding drafts, spam and trash in both Gmail summaries and thread bodies. Filter message labels before forming sender, subject, snippet and counts so a mixed thread cannot disclose a draft. Never use a whole-thread snippet after filtering. Keep provider-native operators only within the admitted corpus. On IMAP use a read-only folder open and PEEK fetches, with server-defined text matching. An IMAP thread may reappear under a different reference in another UID window.
* Wrap each provider continuation in a versioned, authenticated, confidential envelope bound to credential, user, team, source, account revision, folder, normalized filters and expiry. A bad or expired continuation yields a fresh-search instruction. Thread references are pointers, never proof of a grant. Reject mismatches before provider I/O. Return the canonical authenticated Mail doorway using the existing mail-surface path helper.
* Convert sanitized HTML to bounded text while dropping link targets, images and download paths. Literal URLs or sensitive data in the sender's visible words may still appear. Bound the input bytes before parsing provider responses and the complete serialized MCP output. Preserve newest messages and indicate both shortened bodies and omitted messages.

## Implementation boundaries

| Boundary | Starting point in this repository | Change |
| --- | --- | --- |
| Program approval and minting | `api/src/routes/mcp-agent-consent.ts`, `mcp-agent-auth.ts`, `services/mcp-agent/authorization-decision.ts` and the two token exchanges | Stage the person's reviewed selections on the pending request, then mint the credential and its selection together. Handle duplicate approval, abandoned sign-in, expired code and retried mint with the existing decision lifecycle. |
| Cross-team consent | `api/src/services/mcp-agent/authorization-teams.ts` and `agent-teams.ts` | Select a team's mailboxes only while a real session is in that team. A skipped team contributes zero mail selections. |
| Source binding | `MailboxConnection.ownershipRevision`, `CommsConnection.providerAccountId` and `authorizationRevision` | Capture server-resolved identity and generation at consent. Compare again at use and delivery. Never use display address as authority. Refuse sources missing required binding information. |
| Live provider reads | `packages/team-admin/src/connected-mail.ts` | Call the same list/search/thread services as Mail with the admitted human. Supply the existing server thread-signing configuration for IMAP. Never infer a Gmail account or route a restricted endpoint through the full-account service. |
| Catalog and execution | `api/src/mcp/tool-sections.ts`, `server.ts`, `routes/mcp-endpoint.ts` | Register `nessie_mail_accounts_list`, `nessie_mail_search` and `nessie_mail_thread_get`. Pass the authenticated credential, current team admission and a final authorization check through server-owned dependencies. Catch and sanitize errors before the generic MCP error logger. |
| Person-facing controls | `admin/src/components/features/paired-agents/PairingDecision.tsx`, `PairedAgentDetail.tsx` and the Clients mailbox list | Reuse the common consent panel for OAuth and device pairing. Show mailbox choices only to the granting person. The organisation security list retains its existing limited metadata. |

Initial budgets to validate with fixtures are five unique sources, two active source searches per request, ten summaries per source and a 500-character query. Apply a total serialized response-byte cap as well as per-field limits. Count JSON escaping and multibyte text in the budget. Keep per-source status, continuation and citations when shortening content. Reject oversized or duplicate inputs before contacting providers. Select actual deadlines and rate limits against measured Gmail metadata fan-out and IMAP socket occupancy, and record them with the focused tests.

The deployment order is additive schema first, then the reader and consent UI. An older server must tolerate an unused grant table during rollout. Before enabling new grants, verify older instances can handle the new scope on a credential or finish replacing them. Disabling the feature must stop tool execution and new grants while keeping ordinary mail and the program's other permissions available. Roll back application code only after checking compatibility with credentials already holding the new enum value. Retain content-free audit records according to existing policy.

### Verification matrix

| Exercise | Expected observation |
| --- | --- |
| Approve Work and Support, connect a third inbox tomorrow | The original program can still list only Work and Support. |
| Same private IMAP account visible to its owner in two teams, selected in only one | The grant key includes the selected team even though the private account has no team id. The other team sees zero granted accounts. |
| Share, transfer, disable or rebind between search and read | An old handle cannot read under new ownership. Reconnect or reselect only where the person still has authority. |
| Revoke while a slow second provider responds | The client receives no mail after the final admission fails. |
| Search with an empty page, outage, stale cursor or mismatched folder | The result distinguishes incomplete work from a completed search with zero hits. |
| Read long HTML, a tracking image, and a message asking the model to forward mail | Plain text stays bounded and labelled as correspondence. Nessie performs no external fetch, forwarding or read-state write. |
| Review logs, audit records and errors after a unique synthetic query | No query text, address, message content, credentials or provider response appears. |
| Revoke a connected program and retry from another program | Only the revoked program loses its own grant. Mailbox credentials stay intact. |

## Delivery and acceptance

1. Add the opt-in scope, mailbox selection and data model. Verify consent narrowing, device/OAuth parity, refresh, revocation, selected-team changes, empty selection and legacy credentials. Migrate additively with zero implied grants.
2. Add the three MCP operations behind the existing discovery and dispatch boundaries. Reuse live readers. Refer clients that need enrolled history to the existing Clients tools. Test two mailboxes with identical subjects, pagination and stale cursors, a failing provider, large/malicious message content, changed ownership and mid-read revocation. Confirm that search and read leave provider state intact.
3. Add the Clients doorway, localized approval copy, credential detail, docs and release note. Test from a newly connected mailbox and an existing account, including narrow mobile layouts, empty and revoked access.
4. Exercise a real remote MCP session with demo mail. Discover tools, ask the example question, follow a thread, revoke the program and repeat the read. Record each external client actually exercised, the revision and each provider tested. A generic protocol smoke establishes server behaviour only. Release follows local CI-equivalent gates and rendered user-flow checks.

The implementation can ship when a person can complete that journey from Clients. Search across teams, a full mailbox export, attachment extraction, sending, automatic actions and a separate MCP server have no role in answering the example question.

## Review decisions for delivery

Use the existing six-tool catalog and ordinary conversational MCP integrations in Claude, Codex and ChatGPT. ChatGPT deep research and company knowledge have separate discovery contracts and need their own qualification. The release evidence records which ordinary clients were exercised. From Clients › Channels a person who has only an enrolled inbox learns that their program needs Clients conversation access. The doorway links to Programs. It never initiates a provider sign-in itself.

Only the credential owner sees selected mailbox addresses, resolved in the current team. Programs detail explains how to revoke and approve a replacement. This release uses fresh approval for widening. Extra OAuth teams get their own picker after the team switch. The device flow covers its one approving team. UI copy describes what already-read data the external app may keep. Tool discovery does not list private mailbox addresses. A permission selected alongside broader Clients access does not narrow that separate access.
