# Clients: conversations, contacts, CRM and the Outbox

Area `CL`. Plan step 3 adds one Related group to this area: a customer's
tickets from their conversations. Whether CRM records enter search and Related
is decision D6, and DeepCRM is the partial-by-contract case. Everything else
is baseline. Campaigns, Clients channels and phone are in
[campaigns-and-phone.md](campaigns-and-phone.md). Shared rules are in
[common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner and reader | Notes |
| --- | --- | --- | --- |
| Customer conversation | `client_conversation` | `CommsConversation`, `CommsMessage` | Arrives by email, SMS, social message or website chat; claimable; has a sales stage |
| Contact | `contact` | `CommsContact`, identities | Assigned to CRM records by reference |
| CRM record | `crm_record` | DeepCRM, remote, per person | Provider-defined objects; relations; timeline; journal |
| Contact list | — | `CommsContactList` | Members are CRM records by reference |
| Outbox item | `outbox_item` | `OutboxRequest`, `OutboxItem`, versions | One agent-prepared message per person; only a person's Send sends |
| Client task (follow-up) | — | `clients_task_*` | |
| Saved reply | — | saved reply spaces | |

## Where it lives today

- **Screens.**
  - Customers live at `/comms/customers/:provider/:teamId/:recordId` and
    businesses at `/comms/businesses/…`.
  - Conversations live at `/comms/conversations/:id`; opening one makes 10
    reads.
  - The Outbox has its own screen.
  - `CrmRecordDetail` imports nothing about tickets.
- **Agent tools.** Builtin `clients`, 38 tools, including `clients_reply`,
  `clients_crm_record_write` (one tool with an action union) and the record
  tools.
- **MCP.**
  - `clients-inbox`, 42 tools: conversations, replies, translations,
    stages, tickets.
  - `clients-outbox`, 32 tools.
  - `clients-people`, 85 tools: contacts, lists, imports, CRM records,
    watches, tasks.
- **Search.**
  - Contacts by local strings, at most 10.
  - CRM records through pickers and DeepCRM.
  - Customer channel history through `clients_*` reads.
  - The shell search covers none of these.
- **Links.**
  - Conversation ↔ ticket: `comms_conversation_tickets`, shown on the
    conversation and the ticket, not on the customer.
  - Contact → CRM record.
  - CRM record ↔ CRM record: DeepCRM relations with inverse labels.

## Access rules the cases hold

- **Scopes and grants.** Clients sections need `clients_read`,
  `clients_write` or `clients_send`. Endpoint and channel grants apply.
- **Agents on channels.** An agent answers only on a channel it was added to.
- **DeepCRM.** Every call acts for one person, and is signed as the person the
  run carries ([DeepCRM](../../../standards/deepcrm.md)).
- **Customer runs.** A customer's run is confined. It records outcomes only
  through the closed `clients_record` form
  ([customer-run records](../../../standards/clients-records.md)).
- **Sending.** Preparing an Outbox item sends nothing.

## Cases

### Baseline (CL-B)

| Id | Recorded on current main |
| --- | --- |
| CL-B1 | Reads to open a customer and a conversation, cold and warm |
| CL-B2 | Tool calls and time to answer "what is the state of the Acme deal and what did we promise last week" on each lane ([retrieval](../retrieval.md#the-three-questions-before-and-after)) |
| CL-B3 | Whether DeepCRM can admit inside its own query. This settles D6 |
| CL-B4 | Drift between `clients_crm_record_write` and the MCP CRM record tools |

### Find (CL-F)

| Id | Case | Expected |
| --- | --- | --- |
| CL-F1 | A customer by name in the shell | Not in step 2 scope unless D6 says so. If out, coverage names CRM as not searched |
| CL-F2 | If D6 brings DeepCRM in: a CRM record by name, field or misspelling | Found within the person's DeepCRM access. If DeepCRM cannot admit inside its query, results are marked partial |
| CL-F3 | A customer conversation by message text | Baseline only; coverage reported |

### Open and card (CL-O)

| Id | Case | Expected |
| --- | --- | --- |
| CL-O1 | A CRM record card (if D6 is in) | Name, object type and the destination with its three or four ids; signed as the viewer |
| CL-O2 | A conversation card in a ticket's Related panel | Shown only to viewers admitted to the conversation |

### Related (CL-R)

| Id | Group | Step | Expected |
| --- | --- | --- | --- |
| CL-R1 | Customer → tickets from their linked conversations, on `CrmRecordDetail` | 3 | Read through the Clients owner of `comms_conversation_tickets`, as a declared two-step link with both steps admitted. Never traverses a conversation the viewer cannot read. No counts; "more" from an admitted row |
| CL-R2 | CL-R1 when DeepCRM is slow or failing | The group is omitted or partial, and never shown as "unavailable because something is hidden" |
| CL-R3 | CL-R1 with a hidden conversation linking a hidden ticket | Nothing about either |
| CL-R4 | A customer's mail threads (step 3 fourth-caller candidate, branch only) | Decides growth, as in TB-R1 |

### Verbs (CL-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| CL-V1 | Reply to a customer | Route `sendHumanCommsReply`, `nessie_clients_reply_send`, builtin `clients_reply` |
| CL-V2 | Create a CRM record | `nessie_clients_crm_record_create`, `clients_crm_record_write` |
| CL-V3 | Create a ticket from a conversation | `nessie_clients_conversation_ticket_create`, route |
| CL-V4 | Send an Outbox item | The person's Send, `clients_outbox_email_send` |

### Agent questions (CL-Q)

At least 10 held-out questions per lane.

| Id | Question | Needs |
| --- | --- | --- |
| CL-Q1 | What is the state of the Acme deal, and what did we promise last week? | The record, its conversations and the promise in the correspondence |
| CL-Q2 | Which tickets came out of Acme's conversations? | CL-R1 |
| CL-Q3 | Who is the contact for Acme's invoices? | Contacts and the record |
| CL-Q4 | Prepare a follow-up email to everyone on the trade-fair list | Outbox items, never sent |
| CL-Q5 | CL-Q1 with DeepCRM timing out | Says CRM was not searched |
| CL-Q6 | Move Acme to the negotiation stage | The sales-stage tool, within access |
| CL-Q7 | CL-Q1 in German | The same answer |
| CL-Q8 | CL-Q2 by a member without `clients_read` | Refused |
| CL-Q9 | Is there any conversation with Kovář? (none) | Searched-nothing |
| CL-Q10 | Summarise yesterday's unanswered customer messages | Conversation list and claims |

### Hidden rows and disclosure (CL-H)

| Id | Case | Pass |
| --- | --- | --- |
| CL-H1 | O-H on CL-R1 for Ada, Ben, Owen (team A and team B selected) and Dev | Per common |
| CL-H2 | A customer's run (website chat) asks about another customer | Confined; nothing from another record |
| CL-H3 | A DeepCRM record the person cannot read, linked from a ticket | No title on the ticket |

### Unknown and incomplete (CL-U)

| Id | State | Case |
| --- | --- | --- |
| CL-U1 | Partial by contract | DeepCRM without in-query admission |
| CL-U2 | Timed out | DeepCRM past its timeout |
| CL-U3 | Not searched: not offered | CRM and conversations in the shell search when D6 is out |

### Journeys (CL-J)

| Id | Journey | Step |
| --- | --- | --- |
| CL-J1 | A customer's page shows tickets from their conversations; open one; Back returns | 3 |
| CL-J2 | With DeepCRM slowed, the customer page still renders, without the group or with a partial notice | 3 |

## Gates

| Step | Gate |
| --- | --- |
| 3 | CL-R1–R3 pass; CL-H1 passes; CL-J1 and J2 pass |
| 2 (only if D6 is in) | CL-F2 meets the search statistics, with CL-U1 and U2 reported correctly |
