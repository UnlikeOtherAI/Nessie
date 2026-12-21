# Clients conversations

Open **Clients → Inbox** and choose a conversation. The reader shows its messages,
attachments, contact and current assignment. Open a message’s actions to change
whether it needs a reply. Claim the conversation to handle it yourself, or use
**Resume agent** to hand it back. In the sender view, **Prepare** asks the channel
agent to draft from the selected emails or the sender’s full history.

## What the Inbox lists

The Inbox lists a conversation once its customer has written in it. A first
message sent from **Clients → Outbox** — including one sent from the owner's
private email sender (`outbox-private:`) — waits under **Outbox → Sent** until
the customer replies, and a mail thread holding only automated messages stays out
too. `CommsConversation.awaitingFirstReply` records the fact:
`startCommsMailboxConversation` and `startCommsSmsConversation` set it for an
Outbox send, mailbox sync sets it for an automated-only thread, and the
`sales_message_arrived` trigger clears it when an inbound customer message
lands. Once a customer replies on an `outbox-private:` thread,
`syncPrivateOutboxEndpointReplies` imports only replies on existing streams (leaving
unrelated personal mail unread and private), the team sees the conversation in
**Clients → Inbox**, and the mailbox owner can reply directly while teammates
without that personal mailbox cannot send through it. The rule holds in every team,
before and after its [sales-lifecycle rollout](../deployment/clients-sales-lifecycle-rollout.md).

`commsConversationWhere` (`packages/team-admin/src/comms-conversation-query.ts`)
applies it as the `queue` membership. The Inbox list in every view, the menu
counts, the Dashboard, `nessie_clients_conversation_list` and an agent’s
`clients_list` share that query, and the Inbox’s Lifecycle counts
(`outboxSummary`) test the same flag, so a count always matches the rows it
opens. A lookup takes the `history` membership and reaches the conversation
while it waits: a search, or one contact’s conversations (the contact page and
`contactId`). The conversation’s own address and the sent Outbox item’s **Open
the conversation** link open it as before. A follow-up sent on a conversation
the customer has already written in stays in the Inbox.

The focused database checks are
`packages/team-admin/test/outbox-inbox-membership-db.test.ts` and the
first-send case in `api/test/comms-inbox-postgres.test.ts`.

## Sender activity

The sender reader opens all original activity histories. Each email page
checks the source conversations together after selecting the messages. Missing
access to any source refuses the page. Reopening it advances the read cursor
only if the page contains a newer message.

`GET /api/v1/comms/conversations/:id/sender/activity` accepts `identityId`,
an optional `endpointId` and up to 20 comma-separated, distinct `threadIds`.
The server intersects the requested IDs with this sender's history and checks
the live room and mailbox permissions for each candidate. Only this request
shares those checks. Each returned `{threadId, page}` uses the ordinary thread
message projection, disclosure checks and cursor. A missing thread gets no
page. The reader handles a missing page as an error for that history alone.
Older messages use the original thread route. The sender opens no extra
streams and shares one ten-second foreground timer across the histories.

## MCP

The tools run in the selected team with the same channel access as the Inbox.
Reading over MCP leaves the person’s unread count alone and sends no read receipt.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_conversation_list` | `clients_read` | List conversations with their automation status, latest delivery and lifecycle. Filter by channel, selected team, assignee or CRM stage. A first Outbox send appears once the customer replies; `search` or `contactId` finds it sooner. |
| `nessie_clients_conversation_get` | `clients_read` | Read the contact, translation and language policy, channel reply limits and windows, Outbox reply anchor, and messages with their disposition, delivery error, translation source and attachment ids. |
| `nessie_clients_assignee_list` | `clients_read` | List the people who can handle the conversation. |
| `nessie_clients_note_add` | `clients_write` | Add an internal note. |
| `nessie_clients_conversation_claim` | `clients_write` | Assign the conversation to yourself and pause the channel agent. |
| `nessie_clients_conversation_update` | `clients_write` | Change the topic, state or assignee. |
| `nessie_clients_message_disposition_set` | `clients_write` | Mark a customer message No reply needed or restore Needs reply using the conversation’s current revision. |
| `nessie_clients_conversation_automation_resume` | `clients_send` | Clear the assignee and resume the channel agent, which can answer a waiting customer. Use the current revision. |
| `nessie_clients_attachment_read` | `clients_read` | Extract bounded text from a received file or read PNG, JPEG, GIF, and WebP as image content up to 2 MiB. Text and Office reads give a continuation offset. PDFs read the first pages of their text layer. |
| `nessie_clients_message_attachments_retry` | `clients_write` | Retry failed file downloads if you manage the channel. |
| `nessie_clients_sender_get` | `clients_read` | Read sender activity and message ids across accessible conversations. Optionally filter by channel and pass `nextCursor` as `before`. |
| `nessie_clients_sender_request` | `clients_write` | Ask the channel agent to prepare a reviewed reply for a sender’s emails. Reuse `clientMessageId` on retry. |
| `nessie_clients_conversation_tickets_list` | `clients_read` | Read linked tickets you can open and the count hidden by access rules. |
| `nessie_clients_conversation_ticket_draft` | `clients_write` | Have the model draft a ticket from the conversation for a project you can reach. Nothing is written. |
| `nessie_clients_conversation_ticket_create` | `clients_write` | Create the ticket and link it to the conversation. Reuse `requestId` on retry. |
| `nessie_clients_conversation_records_list` | `clients_read` | Read the channel agent’s records and pending stage or next-step proposals. |
| `nessie_clients_conversation_draft_approval_get` | `clients_read` | Read the frozen email awaiting the granting person’s approval. |

For record proposals and frozen email drafts, open the returned `reviewPath` on
your Nessie site in the same team. The named approver decides there.

## WebMCP

Inspect a conversation and open the message’s context with `page_click` and
`gesture: "context"`. Inspect the open menu for its actions, including **No reply
needed** and **Needs a reply** when available. Run the local browser check with
`pnpm --filter @nessie/admin test:e2e:comms-message-menu` and the paired HTTP
check through `test:mcp-oauth` with a migrated `DATABASE_URL`.
