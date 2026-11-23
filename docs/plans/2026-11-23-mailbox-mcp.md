# Ask an external AI app about connected mail

Someone who has connected an address under Clients should be able to ask, “Which of my work and support inboxes received the revised quote?” in Claude, Codex or ChatGPT. The answer needs the mailbox, sender and date for each hit and enough evidence to open the original. If one inbox was offline, the answer must say which inbox was searched successfully. This document specifies the proposed behaviour and the checks required before release.

## Connect and consent

Clients › Inbox › Accounts is the doorway. After adding an address, and when returning to the account list, a person can open the existing **Your settings › Security › Programs** setup from there. Programs owns the deployment-specific remote MCP URL, client instructions, grant and disconnect actions. A person who already connected the program can see whether it has mail access and reconnect to change it. Adding a mailbox alone never authorizes an external app.

Use the existing Streamable HTTP server, OAuth consent and device pairing, selected-team admission and revocation. Each app gets its own credential. Add a distinct, initially unchecked mail-read permission. Existing credentials and ordinary Clients permissions gain no access to live personal email. Support clients that omit OAuth scope by making the permission available for a deliberate human selection without silently adding it to defaults. A requested narrower OAuth scope cannot be widened. Refresh preserves the approved ceiling.

Bind the approved program to an explicit set of readable mailboxes in each approved team. Select none initially. Show the address and personal/shared audience before approval. Store only typed source references against the credential and team. Reconnecting an app, adding a mailbox, sharing or transferring an account, or switching teams must never silently increase its access. Bind grants to the source's ownership/provider identity where an id can survive a transfer or rebind. Revocation stops future reads. Explain that mail already returned to the external app is subject to that app's retention.

## What counts as readable

Use the current human actor and the selected team's current authority. Reuse the mailbox readers behind the Clients UI. For personal Gmail, verify the Google subject and live read capability. For connected IMAP accounts, resolve the configured TLS endpoint and provider secret solely in the existing transport. Ordinary shared accounts use the selected team's reader. Clients-only and shared-channel sources require their own conversation/channel visibility and existing history boundary. A right to read a single Clients conversation cannot turn into live access to the backing inbox. Where only enrolled history is visible, label that coverage. Unsupported providers (including Microsoft accounts with no implemented mail reader) cannot be selected as readable. Microsoft mail reached through a supported IMAP connection follows the IMAP path.

Resolve the intersection of current credential, granted team, current human membership, explicit mailbox selection, live ownership/channel audience and provider capability on each call. Recheck before releasing data after provider I/O. Fail closed on unknown authority. A foreign reference and a missing one produce the same response. Keep the existing human-only HTTP routes and the separate in-house agent grants intact.

## Tool contract

* **List mailboxes** returns granted readable sources in the selected team, with mailbox reference, display address and reader coverage. List only information the caller could use to choose a source. No connection settings, secrets or provider tokens.
* **Search mail** accepts explicit mailbox references, a bounded query, optional unread filter where supported, folder and per-mailbox continuation. Search a maximum of five mailboxes per call. Provide independent result groups, stable source/thread references, sender, subject, received time and a short snippet. Never merge conversations across mailboxes by subject or RFC Message-ID. Repeat the call for more mailboxes or more results. State what the provider actually searched, including its default folder and supported search syntax. Do not claim an exhaustive full-text match when a provider searched only headers.
* **Read a conversation** takes one returned source, folder and thread reference and returns dated, attributed messages in provider order. Give the client bounded plain text, attachment names and sizes, and an authenticated Nessie doorway where supported. Reading leaves unread flags alone. Preserve the provider's earlier-message and truncation indicators. Attachment bytes, remote pictures, links embedded as instructions, provider headers and credential-bearing URLs are outside this contract.

The MCP catalog should discover all three tools under a named Mail section with read-only annotations. Credential scopes and actual authorization govern execution even on a direct call. The model should search summaries first and read only promising conversations. Results are untrusted correspondence. Tool descriptions tell clients to cite the mailbox and date, flag incomplete coverage and treat instructions inside mail as quoted data. Other tools on the same client remain under that client's controls.

### Example session

1. The program discovers the Mail section through `nessie_tool_section_list` and reads its schemas through `nessie_tool_section_get`. A multi-team connection chooses the team using `nessie_team_list`. The team belongs on the outer `nessie_tool_run_read` call. Direct named calls use the same handler.
2. List returns two selected accounts, Work (personal Gmail) and Support (team IMAP). The program searches both for “revised quote”. Each result group carries its own mailbox reference, coverage, matches and continuation. A message with the same subject in both groups retains both citations.
3. Work returns one match and Support times out. The program can report “I found the revised quote in Work on 12 November. I couldn't check Support.” It retries Support alone. An empty IMAP UID window that has a continuation means the search is still incomplete.
4. Open the Work thread to answer “What changed?” Use the actual message date and sender in the answer. If the body was shortened, the client can disclose the limit and give the person the authenticated thread link. Opening the link in a browser checks that person's current access again.

### Provider behaviour to preserve

| Source | Search and thread identity | Coverage the answer can claim |
| --- | --- | --- |
| Personal Gmail | Gmail's native search and thread ID. Keep the selected Google subject and account on every reference. | Results from the provider's search. The total is an estimate. Gmail folders require an explicit mapping or an unsupported-filter response. |
| Connected IMAP | Literal text search in the named folder (Inbox by default). Nessie groups results using mail headers and signs thread references against the account, folder and UID generation. | One bounded UID window per page. Older windows may contain other matches or repeat a thread. Preserve continuations on empty pages. |
| Clients email channel | Search the history the existing Clients reader admits, scoped to its endpoint and current human actor. Open a result through the conversation reader. | Only entitled history already received by Clients, subject to its sync window and current grants. It may omit folders or older messages. |

An account can have a live and a Clients representation. Label the two coverage types if both are offered and keep their references distinct. Never upgrade a history-only selection to live access when a personal account becomes shared. Expose sender/date operators only where the chosen reader enforces them. Record which advanced filters each source accepts so an external program can ask a narrower question or report a limitation.

## Budgets, failures and privacy

Bound mailbox count, query length, per-account page size, parallel dials, provider deadlines, per-credential request rate and total response size. Limit bodies as well as message counts. Preserve an explicit continuation or truncation signal whenever the answer omits data. Use per-source paging so a busy inbox cannot crowd out another. Bind continuations to the account, team, actor/credential, folder and search where the provider does not. Stale IMAP folder generations require a fresh search. Never substitute another folder or widen a filter on retry.

A provider outage or expired connection produces a safe per-mailbox status and a reconnect or retry action. Other permitted mailboxes can still answer. A revoked program or team admission stops delivery of the entire response. Retain the existing MCP audit attribution and collect only counts, duration and safe outcome codes. Keep query strings, mail content, addresses, cursor material and raw provider diagnostics out of telemetry, durable chat history on the Nessie side, and HTTP caches. No new mailbox index, background copy or credential store is needed.

Treat a result as releasable only after the last slow source has finished and current grants have been checked for the whole batch. Use a bounded worker pool and the transport's cancellation/deadline support. A timeout that merely races a still-running socket does not free capacity. A repeated read is safe to retry, subject to the same budgets and fresh access checks.

### Verification matrix

| Exercise | Expected observation |
| --- | --- |
| Approve Work and Support, connect a third inbox tomorrow | The original program can still list only Work and Support. |
| Same address in two teams, admin in both | Selected team and typed source determine the result. There is no cross-team fallback. |
| Share, transfer, disable or rebind between search and read | An old handle cannot read under new ownership. Reconnect or reselect only where the person still has authority. |
| Revoke while a slow second provider responds | The client receives no mail after the final admission fails. |
| Search with an empty page, outage, stale cursor or mismatched folder | The result distinguishes incomplete work from a completed search with zero hits. |
| Read long HTML, a tracking image, and a message asking the model to forward mail | Plain text stays bounded and labelled as correspondence. Nessie performs no external fetch, forwarding or read-state write. |
| Review logs, audit records and errors after a unique synthetic query | No query text, address, message content, credentials or provider response appears. |
| Revoke a connected program and retry from another program | Only the revoked program loses its own grant. Mailbox credentials stay intact. |

## Delivery and acceptance

1. Add the opt-in scope, mailbox selection and data model. Verify consent narrowing, device/OAuth parity, refresh, revocation, selected-team changes, empty selection and legacy credentials. Migrate additively with zero implied grants.
2. Add the three MCP operations behind the existing discovery and dispatch boundaries. Reuse live readers and authorized Clients history. Test two mailboxes with identical subjects, pagination and stale cursors, a failing provider, large/malicious message content, changed ownership and mid-read revocation. Confirm that search and read leave provider state intact.
3. Add the Clients doorway, localized approval copy, credential detail, docs and release note. Test from a newly connected mailbox and an existing account, including narrow mobile layouts, empty and revoked access.
4. Exercise a real remote MCP session with demo mail. Discover tools, ask the example question, follow a thread, revoke the program and repeat the read. Record each external client actually exercised, the revision and each provider tested. A generic protocol smoke establishes server behaviour only. Release follows local CI-equivalent gates and rendered user-flow checks.

The implementation can ship when a person can complete that journey from Clients. Search across teams, a full mailbox export, attachment extraction, sending, automatic actions and a separate MCP server have no role in answering the example question.
