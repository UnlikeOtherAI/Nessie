# Clients conversation tickets

A person handling a Clients conversation can turn it into a ticket. One model
call drafts the ticket from the conversation; the person reviews it in the
ordinary ticket dialog and creates it; the ticket and the conversation link to
each other. This manual flow always waits for the person.

## Home and doorways

- **Doorways.** The conversation header's More menu (**Create ticket**) and
  each message's menu (**Create ticket from this message**, which centres the
  draft on that message). Both show only with `permissions.canNote`.
- **Surface.** `TaskDialog` in create mode, through its `source` prop
  (`useTaskDialogCreate.ts`): the wrapper
  `admin/src/components/features/comms/tickets/ConversationTicketDialog.tsx`
  adds a header (where it came from, drafting, Draft again), a footer (the
  conversation's files and who will read the ticket) and its own create door.
  There is no second ticket form.
- **Afterwards.** The ticket shows "Created from a Clients conversation" with
  Open for a reader who may read the conversation
  (`TaskClientConversationLine.tsx`). The conversation shows its tickets under
  its header (`ConversationTicketsChip.tsx`); a ticket the reader cannot open
  is only counted.

## Draft

`POST /api/v1/comms/conversations/:id/ticket-draft`
(`api/src/services/comms/conversation-ticket-draft.ts`) writes nothing.

- **Context** (`conversation-ticket-context.ts`), read as the person: the
  latest 60 messages, or 20 before and 40 after the anchor message, at most
  4,000 characters each and 24,000 in total, newest kept first; the files by
  name and type, never bytes; the client's name, company and lifecycle stage
  from the contact reader; the board's non-epic types; and the five newest
  person-written tickets on that board **the person may read**, so a draft
  never echoes a ticket they cannot open.
- **One call**, JSON, on the team's `medium` level through
  `resolveOrganisationModel` (fails closed on residency; never the deployment
  model), through `organisationChatJson` — the shared organisation-paid client
  that translation also uses. No local usage target gates it.
- **The model decides** what was reported, type, priority, the output
  language (the examples' language, else the person's interface language) and
  which messages and files carry the report. Code never inspects message text.
- The model sees indexes only. Its answer is mapped back by index; an index out
  of range is dropped. Nothing it returns is used as an id or a URL.
- Failures: `409 TICKET_DRAFT_MODEL_UNAVAILABLE`, `402` when credits are
  exhausted, `502 DRAFT_UNAVAILABLE`. The dialog stays a working manual form in each case.

## Create

`POST /api/v1/comms/conversations/:id/tickets`
(`api/src/services/comms/conversation-tickets.ts`):

1. `canNote` on the conversation, in the selected team.
2. A board of a project the person may open (`listAccessibleProjectIds`); a
   source-managed board takes no native ticket.
3. Ticked files must belong to a message of this conversation that still names
   them. Each is **copied** with `FileService.copy` into an upload owned by the
   person, then linked like any description upload. The conversation's file
   keeps its own readers.
4. The ticket is created by `createHumanTask`, the create every door calls,
   with `id = requestId`. A retry by the same person finishes the same ticket.
5. One manual `CommsConversationTicket` row holds IDs only, with at most one source conversation
   per ticket. A copy whose ticket was not created is deleted.

## Disclosure

The ticket's readers are the project's; the conversation's are its channels'.
Moving content across is the person's explicit act in the dialog, which names
the audience in one sentence and lists every file unticked unless the draft
named it. The prompt keeps contact points out of the draft; the person edits
the rest. See [disclosure boundaries](disclosure-boundaries.md).

## MCP

`nessie_clients_conversation_tickets_list` (`clients_read`) returns the same
links and hidden count as the conversation’s Tickets chip.
`nessie_clients_conversation_ticket_draft` and
`nessie_clients_conversation_ticket_create` (`clients_write`) are the
conversation's **Create ticket**: the draft writes nothing and is shown to the
person, and the create links the ticket with the fields they agreed. Both call
`createConversationTicketActions`, the service the browser routes call, so a
program's ticket is narrowed by the same projects, parent and roster. A ticket
created this way carries the credential as its origin and starts no agent work.

## Support handoff

Install **Technical triage for Support** on the shared CTO agent for each managed
team channel. Choose a native board and a channel in the same project. Grant
the CTO Read Ticket. Grant the shared Support agent the report tool and
write access to the relevant Clients channels. Use it from an interactive
internal conversation in that project. Customer reply runs cannot call it.

`clients_support_report` and `nessie_clients_support_report` take an inbound
message and conversation. The paired tool needs Clients and Boards read and
write scopes. Compare the board’s existing reports and judge whether the
symptom matches. Attach by ticket ID, create with a project-safe title visible to all board readers and the
latest `comparisonRevision`, or dismiss with a reason. Creation rechecks the
comparison under a board lock. Missing or stale revisions return refreshed
candidates for the agent to judge. A dismissal leaves one internal note
and no chip. Summarise impact in project-safe terms without customer
identifiers or quotes. Sentry issue IDs require an accepted delivery from
the team's active integration and its issue on that board. PostHog event
IDs are refused until ownership can be verified. No customer text or files
are copied automatically.

An advisory transaction lock and a unique message ID keep replay from
creating extra tickets or notes. Deleting the ticket keeps a terminal
`removed` claim until the conversation is deleted. Withdrawn reports no
longer establish an Inbox or CRM association. Multiple reports can point at the same
ticket. Only the title becomes the shared purpose. Each report's reason and
verified references stay on its source link. Ticket detail shows these with
the channel and Open action after checking both the message and the viewer's
current access. Restricted sources contribute only to the count. The Inbox
shows the triage outcome and board status to readers with access to both.
Support owns follow-up. Engineering work requires separate authorisation.

## Internal delivery

`clients.support_triage` is an untrusted event scoped to one managed team
endpoint. Only an explicit Support handoff
queues a wake. The queue carries a report ID. Dispatch rechecks trigger,
author, endpoint, project, board and agent, then groups the thread by ticket.
Only live routes contribute to the impact. Count linked local contacts once
and report unlinked messages separately. Under the thread lock, the actor's
delivery must belong to the run's kickoff. The final folded delivery supplies
the report and receives the result. A wake limit queues a fresh attempt for
the next available slot in both rolling windows. The receipt and delayed job
commit together. The CTO reads report summaries only through the pending
wake and only from routes still authorised for that agent and channel.
Write project-safe conclusions without quoting source material.

Only the linked ticket may be read. The result tool checks the delivered
wake, the active route and project disclosure again. One transaction writes
the assessment to the ticket, adds a proposed unchecked acceptance case
unless dismissed or the Eval list is full, and updates the disposition on linked reports. This wake
has no customer send, CRM write, grant, priority, assignment or coding tool.

## Verification

Run `api/test/support-triage*-postgres.test.ts` and
`worker/test/db/support-triage*.test.ts` against an isolated migrated database.
The component check is `node admin/e2e/support-triage/run.mjs`. With that
isolated database, `NESSIE_TRIAGE_BROWSER_DB=1 node --import tsx admin/e2e/support-triage/run.mjs`
also exercises withdrawal and grant removal in two browser contexts.

`test:clients-tickets` and `test:clients-translation` on `@nessie/api`, through
Turbo with `DATABASE_URL` exported. Design history:
[the plan](../done/2026-11-17-clients-conversation-to-ticket.md).
