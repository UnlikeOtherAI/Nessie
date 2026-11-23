# Provider reads for a program outside Nessie

The provider half of [the mailbox MCP plan](../../plans/2026-11-23-mailbox-mcp.md).
`listConnectedMailThreads` and `readConnectedMailConversation`
(`packages/team-admin/src/connected-mail.ts`) take an optional, server-only
`ConnectedMailDeps.externalMailRead: { signal: AbortSignal }`. Only the MCP
adapter sets it. Human Mail pages, Clients sync and agent tools leave it unset
and behave as before.

## What the flag changes

| | Person-facing read (unset) | External read (set) |
| --- | --- | --- |
| Shared policies | `sharedGmailHistory` / `authorizeSharedMailboxRead` as the caller supplies | Either one with the flag returns `NOT_FOUND` before any database read |
| Gmail corpus | The owner's whole Gmail search; whole-thread snippet | Drafts, spam and trash removed by label before sender, subject, snippet, counts, unread or bodies are formed. A message without `labelIds` is removed. A thread with nothing left is dropped |
| Gmail query | Passed through as typed | `(<query>) … -in:draft -in:spam -in:trash`, so a match must come from an admitted message. Unbalanced `()`, `{}` or `"` → `UNSUPPORTED_FILTER` |
| Gmail folder | Ignored | `UNSUPPORTED_FILTER` before provider I/O |
| Gmail bytes | Unbounded `response.json()` | Bounded before parsing: list 256 KiB, one thread's metadata 1 MiB, one `format=full` thread 8 MiB. Overflow stops the stream → `RESPONSE_TOO_LARGE` |
| IMAP open | `SELECT` | `EXAMINE` (read-only; `\Recent` and every other flag untouched). Fetches remain `BODY.PEEK` |
| IMAP corpus | Every message in the folder | `UNDRAFT UNDELETED` added to every search, and `\Draft` / `\Deleted` headers removed before grouping, snippets and bodies. A thread reference whose seed is a draft or deleted message reads as `NOT_FOUND` |
| Cancellation | Per-read socket deadline only | The signal cancels Gmail requests and body streams, IMAP dials (before lookup, during connect/TLS) and the active socket, which is destroyed. Result: `ABORTED`, never `NEEDS_REAUTHORIZATION` |

Not cancellable: the database reads, credential decryption, a Google token
refresh inside credential loading, and a DNS lookup already in flight (the
dial refuses to connect after it returns).

## Structured filters

`listConnectedMailThreads` also accepts `from`, `subject` and `since`
(`YYYY-MM-DD`, a real calendar day; anything else is `UNSUPPORTED_FILTER`).
They are available to person-facing reads too; no human route sends them yet.

| Filter | Gmail | IMAP |
| --- | --- | --- |
| `from` | `from:"<value>"`: Gmail's token match on sender address or name. A `"` or control character → `UNSUPPORTED_FILTER` | `FROM <literal>`: RFC 3501 substring of the From header; matching is server-defined |
| `subject` | `subject:"<value>"`: Gmail's phrase match on tokenized subject. Same refusals | `SUBJECT <literal>`: header substring, server-defined |
| `since` | `after:<epoch seconds>` of that day's UTC midnight. Whether Gmail's boundary is inclusive is undocumented | `SINCE DD-Mon-YYYY`: internal date on or after that calendar day as the **server** dates it (time and zone ignored) |
| `query` | Gmail search language, full text | `TEXT <literal>`: headers and body, server-defined matching |

The two providers therefore differ at day boundaries and in what counts as a
sender or subject match. An answer should not compare hit counts across them.

## Unchanged limits the adapter must respect

- IMAP scans one 100-UID window per call. Its cursor is unsigned, and it is not
  bound to the query or filters. The adapter seals it.
- Gmail's `pageToken` is Google's own cursor and the result count is an
  estimate. Gmail page size is capped at 100 and each thread costs one
  metadata request (8 in flight).
- IMAP thread references can differ between windows for one conversation.
- Gmail and IMAP bodies arrive as sanitized HTML (or text). They are bounded
  at 100,000 characters per message and 200 messages. IMAP also caps a
  conversation at 2,000,000 response bytes.

## Verification

Wire fixtures, no network:

- `packages/agent-mail/test/mailbox-external-read.test.ts`: a real IMAP
  conversation proves EXAMINE, the exact SEARCH criteria, draft and deleted
  exclusion, unchanged flags, socket destruction on abort and a pre-aborted dial.
- `packages/comms-google/test/mail-external-read.test.ts`: query composition
  and refusals, label filtering before projection, byte bounds and abort.
- `packages/team-admin/test/connected-mail-external.test.ts`: the policy guard,
  pre-provider refusals, the signal reaching Google, `ABORTED` without
  reauthorization for Gmail and IMAP, and read-only IMAP options.

GreenMail 2.1.3 on Maxis returned one delivered quote from an IMAPS inbox
containing an unread quote, a draft and a deleted message with matching
subjects. The reader opened the delivered body. A separate IMAP client
observed identical flags on all three messages before and after. GreenMail
matched the full sender address in this check. A partial sender search
returned no results. Gmail's live query semantics and other IMAP servers
still need individual qualification.
