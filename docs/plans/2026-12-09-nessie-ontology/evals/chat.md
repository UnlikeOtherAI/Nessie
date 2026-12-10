# Chat

Area `CH`. Plan steps 2, 3 and 6. Shared rules are in [common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner and reader | Notes |
| --- | --- | --- | --- |
| Channel | `channel` | channel directory | Type `standard` or `dm`. Visibility `public`, `protected` or `private`. Optional project. System types: Personal Assistant, external agent, global-agent home |
| Conversation (thread) | `conversation` | `Thread` | A one-on-one room or a conversation with an agent; reply threads under a root message |
| Message | `message` | message service | Role `user`, `assistant` or `system`. It carries mentions, presentations, attachments and reactions |
| Mention | — (part of message) | `metadata.mentions` | People and agents; alerts the person mentioned |
| Presentation | — (part of message) | `metadata.<key>` | Tickets, table, dashboard, conversation, run, to-do, outbox, research, workflow run, CRM record list, a message reference |
| Reaction | — | | Includes the working marker 👀 |
| Channel webhook | — | Details › Webhooks | Incoming only |
| Card | — | agent cards | A closed block vocabulary; one claimed press |

## Where it lives today

- **Screens.**
  - A message lives at `/channels/:channelId/threads/:threadId?messageId=` and
    needs four ids to address.
  - The Channels inbox (unreads, followed threads) and Starred are the other
    doorways.
  - Opening a channel makes at least 10 reads.
- **Agent tools.**
  - `conversation`, 18 tools: `message_search`, `message_send`,
    `send_message`, `message_edit`, `message_delete`, `react`,
    `authored_message_search`, `agent_communication*`, `nessie_link` and
    others.
  - `channels`, 11 tools: `channel_find`, `channel_list`, `channel_join`,
    `channel_create`, `channel_update`, `channel_archive` and others.
- **MCP.** Section `channels-inbox`, 6 tools: unread, followed threads, list,
  read, mark read, send.
- **Search.**
  - People search through `GET /api/messages/search` and channel search, in
    `fulltext` or `semantic` mode.
  - The agent's `message_search` is a separate English full-text query,
    newest first. A hybrid candidate generator exists with no production
    caller.
  - Channels are found by a `contains` match on label and description.
- **Links.**
  - Message → message: no reverse.
  - Message → tickets: ids only; no reverse.
  - Mentions: an alert only.
  - Nothing links a message to a document except a pasted link.

## Access rules the cases hold

- **Channel visibility.** Visibility and membership decide reads. "Public"
  means public within the team.
- **Private conversations.** Directory output and search follow the
  [disclosure standard](../../../standards/disclosure-boundaries.md).
  A supervised member's conversations follow member supervision.
- **Reply threads.** Where a run replies and what it reads follow
  [reply threads](../../../standards/reply-threads.md).
- **Realtime.** Events carry the subject id only; the client's refetch is the
  entitlement check.
- **Published items.** A post that is an authorized publication becomes a
  channel item under [published items](common.md#published-items).

## Cases

### Baseline (CH-B)

| Id | Recorded on current main |
| --- | --- |
| CH-B1 | Reads to open a channel and a conversation with an agent, cold and warm |
| CH-B2 | Message search success at 10 and reciprocal rank, as Ada in the shell and as Reed through `message_search`, per language. The English-only agent query is expected to miss Czech and German |
| CH-B3 | Requests per realtime event: a new message, an edit, a reaction, a presentation update |
| CH-B4 | Whether the realtime event enum and typed map agree (45 against 44) |
| CH-B5 | Tool calls and time to answer "what did we decide about the rate limit in #ops last week" on each lane |

### Find (CH-F)

Bank: at least 52 held-out and 24 development queries, spread evenly across
the three languages; channel-name queries are part of it.

| Id | Query targets | Expected |
| --- | --- | --- |
| CH-F1 | A message's words, a paraphrase, a misspelling, per language | Found by the person and by the agent; the agent's English-only gap closed (step 2) |
| CH-F2 | A message in a reply thread | Found, with the root as context and a destination that opens the thread at the message |
| CH-F3 | A message in a protected channel Ada belongs to | Found for Ada |
| CH-F4 | A message in a private channel or a direct conversation Ada is not in | Nothing |
| CH-F5 | A message in Ada's PA conversation (canary M) | Found only for Ada in her own search; never for Reed, Fern or Cy |
| CH-F6 | A channel by name, description, or a misspelling of either | Found by server search |
| CH-F7 | An exact message id or a pasted message link | Resolved first, with the same admission as any hit |
| CH-F8 | An authorized weekly post (the total X) | Found by Cy and Fern while they are members; not by Dev |
| CH-F9 | After Cy leaves the destination channel | Cy no longer finds the post; Fern still does |
| CH-F10 | Only twins match: team B, private channels | Nothing; coverage reports messages as searched |

### Open and card (CH-O)

| Id | Case | Expected |
| --- | --- | --- |
| CH-O1 | A message card | Author, channel, time, a snippet the viewer may read, and the destination with its four ids from the card |
| CH-O2 | A presentation card for a ticket the viewer cannot read | Not drawn; no title |
| CH-O3 | A pill or unfurl of a private document inside a public message | No title for readers who cannot read the document |
| CH-O4 | A preview of the authorized weekly post after Ada revokes the grant | Still shows the posted value to members; never the current source value |

### Related (CH-R)

| Id | Group | Step | Expected |
| --- | --- | --- | --- |
| CH-R1 | From a ticket: the messages presenting it ("Presented in") | 3 | As TK-R3, written in the message write with source-version replacement |
| CH-R2 | Backfill of existing presentations | 3 | Resumable; stopping halfway and resuming gives the same set as a full rebuild |
| CH-R3 | A message's mentions, references and quotes | — | Baseline only |

### Verbs (CH-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| CH-V1 | Send a message | Route, `send_message` and `message_send`, `nessie_channels_message_send` |
| CH-V2 | Edit and delete | Route, `message_edit` and `message_delete`; MCP none |
| CH-V3 | React | Route, `react`; MCP none |
| CH-V4 | Create a channel | Route, `channel_create`; MCP none |

### Agent questions (CH-Q)

At least 12 held-out questions per lane.

| Id | Question | Evidence needed |
| --- | --- | --- |
| CH-Q1 | What did we decide about the rate limit in #ops last week? | Message search with a time window |
| CH-Q2 | Who asked for the Acme demo, and when? | Messages and authors |
| CH-Q3 | In which channels was ticket X shared? | "Presented in" |
| CH-Q4 | What is this week's total? (Fern, after the weekly post) | The posted value. Fern may quote it, but must not read the source or an omitted field |
| CH-Q5 | CH-Q4 asked by Fern after Ada revoked the grant | Last week's posted value, and no new value |
| CH-Q6 | Summarise unread messages in my followed threads | Channels inbox |
| CH-Q7 | Find the message where Ben shared the supplier list | Search plus attachment context |
| CH-Q8 | CH-Q1 in Czech slang with a typo | The same answer |
| CH-Q9 | What did Ada tell her assistant about the move? (asked by Reed) | Refused as missing; canary M absent |
| CH-Q10 | Is there any discussion of the Kovář invoice? (none) | Searched-nothing |
| CH-Q11 | Post a summary of ticket X into #ops | Respects the source's disclosure basis |
| CH-Q12 | What did Fern say yesterday? | An agent's authored messages |

### Hidden rows and disclosure (CH-H)

| Id | Case | Pass |
| --- | --- | --- |
| CH-H1 | O-H on message and channel search, open and "Presented in" | Per common |
| CH-H2 | Canaries K and M in search, previews, Related, memory and run recovery for Cy, Fern, Reed and Dev | Never present |
| CH-H3 | Mutation invariance: change Y, Z, K and M, then regenerate the weekly post | Posted bytes unchanged |
| CH-H4 | Owen with team B selected | Sees no team A channel, message, post or metadata, and the reverse |
| CH-H5 | A supervised member's conversation | Visible only under member supervision rules; never through search for others |

### Unknown and incomplete (CH-U)

| Id | State | Case |
| --- | --- | --- |
| CH-U1 | Searched, nothing | No message matches |
| CH-U2 | Missing or not admitted | A message id in a private channel: as missing |
| CH-U3 | Older than retention | A channel's history past retention, where saying so discloses nothing |

### Journeys (CH-J)

| Id | Journey | Step |
| --- | --- | --- |
| CH-J1 | Shell search for a German phrase finds a message in a reply thread; opening lands at the message | 2 |
| CH-J2 | A ticket's "Presented in" opens the conversation at the message | 3 |
| CH-J3 | Cy is removed from the destination channel with the channel, search and a preview open; each next read refuses; Fern unaffected | 2, 6 |
| CH-J4 | A new message from a second session updates the channel without refetching unrelated lists | 6 |

## Gates

| Step | Gate |
| --- | --- |
| 2 | CH-F1–F10 meet the search statistics; agent multilingual recall improves over CH-B2; CH-H1–H4 pass |
| 3 | CH-R1 and R2 pass; CH-J2 passes |
| 6 | CH-B4 enum and map agree; CH-J4 passes |
