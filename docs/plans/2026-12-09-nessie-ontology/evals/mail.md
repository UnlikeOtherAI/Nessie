# Mail

Area `ML`. Plan step 2. Agent mail and connected mail generators join the
shared search, and the remote, per-account kind is where the search contract
is tested hardest. Shared rules are in [common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner and reader | Notes |
| --- | --- | --- | --- |
| Agent mailbox | — | `AgentMailbox` | An agent's own store |
| Agent mail message | `mail_message` (agent) | `agent-mail-search.ts` | Indexed: chunks, vectors, a simple-language lexical vector |
| Connected mailbox | — | `MailboxConnection` | Gmail, Microsoft 365 or IMAP. Somebody else's store: access and effective user are separate decisions |
| Mail thread | `mail_thread` | `connected-mail-unified.ts` | Addressed by source, account and thread |
| Mail attachment | see [files](files-and-attachments.md) | | Save to Docs or to Finance |
| Calendar invite | see [calendar](calendar.md) | | RSVP from mail |

## Where it lives today

- **Screens.** Connected-mail threads live at
  `/channels/inbox/mail/:source/:accountId/threads/:threadId`. An agent's
  mailbox is under the agent's page.
- **Agent tools.**
  - `email-calendar` (70) covers Google, Microsoft, the mail bridge, mailbox
    tools and email triggers.
  - `agent-mailbox` (5) covers the agent's own mail.
- **MCP.** Section `mail`, 18 tools:
  - `mail_accounts_list`, `mail_folders_list`, `mail_search`,
    `mail_thread_get`, `mail_organise`;
  - attachment reads and saves;
  - drafts, `mail_send` and `mail_send_undo`;
  - `mail_create_ticket`, `mail_send_to_finance`, `mail_calendar_rsvp`.
- **Search.**
  - Agent mail: hybrid over chunks, at most 50 hits, with mailbox authority
    checked on both sides of the query.
  - Connected mail: a provider query per mailbox, UNCONFIRMED.
  - There is no search across mailboxes in the shell.
- **Links.** Mail → ticket (`mail_create_ticket`); mail → Docs and Finance
  (attachments); no reverse read from a ticket to the mail it came from.

## Access rules the cases hold

- **Access and effective user.** Connected-mailbox access and the effective
  user are separate decisions; follow
  [connected mailboxes](../../../standards/connected-mailboxes.md).
- **Send authority.** A pinned send authority applies; restricted-reply
  boundaries apply.
- **Agent mail.** An agent's mailbox is its own store
  ([agent email](../../../standards/agent-email.md)).
- **Remote timeouts.** Each mailbox is a remote authority with its own
  timeout. A slow or failing mailbox is omitted and named in coverage. It never
  delays local results beyond its timeout, and never makes a hidden match
  observable.

## Cases

### Baseline (ML-B)

| Id | Recorded on current main |
| --- | --- |
| ML-B1 | Mail search success at 10 for agent mail and for connected mail, per language, as the mailbox owner and as an agent with mailbox access |
| ML-B2 | Latency per mailbox: p50 and p95, plus the failure rate under an injected slow provider |
| ML-B3 | Tool calls to answer "what did the supplier promise about delivery last week" on each lane |
| ML-B4 | Whether a timed-out mailbox is reported as such or as empty on each surface |

### Find (ML-F)

Bank: at least 40 held-out and 20 development queries, split between agent
mail and connected mail.

| Id | Case | Expected |
| --- | --- | --- |
| ML-F1 | Subject and body words, a paraphrase, a misspelling, per language | Found in the shared search for the mailbox's admitted readers |
| ML-F2 | Two connected mailboxes, one slow past its timeout | Results from the fast one; coverage says "Mail (Ada's Gmail) not searched: timed out" |
| ML-F3 | A mailbox the viewer has not connected | Coverage says "not searched: not connected" |
| ML-F4 | A mailbox shared to Ada by another person | Found only within that share's access |
| ML-F5 | An agent's mailbox, searched by a person who may not read it | Nothing |
| ML-F6 | Only twins match: another person's mailbox, team B | Nothing; coverage unchanged |
| ML-F7 | A pasted thread link | Resolved first, with the same admission |

### Open and card (ML-O)

| Id | Case | Expected |
| --- | --- | --- |
| ML-O1 | A mail thread card | Sender, subject, time, a snippet the viewer may read, and the destination (source, account, thread) |
| ML-O2 | Opening a thread from an account the viewer lost access to | As missing |

### Related (ML-R)

Baseline only.

| Id | Case | Expected |
| --- | --- | --- |
| ML-R1 | From a ticket made by `mail_create_ticket`: the mail it came from | Recorded at baseline: is there any reverse doorway? |

### Verbs (ML-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| ML-V1 | Send | Composer, `mail_send`, builtin Google and Microsoft send tools |
| ML-V2 | Create a ticket from mail | Mail reader action, `mail_create_ticket` |
| ML-V3 | Save an attachment to Docs | Reader action, `mail_attachment_save_to_docs` |

### Agent questions (ML-Q)

At least 10 held-out questions per lane.

| Id | Question | Needs |
| --- | --- | --- |
| ML-Q1 | What did the supplier promise about delivery last week? | Connected mail search, then a thread read |
| ML-Q2 | Did Acme reply to our quote? | Search by sender |
| ML-Q3 | Find the invoice from Kovář and save it to Finance | Search, then save |
| ML-Q4 | ML-Q1 with one mailbox timing out | The answer names the mailbox that was not searched |
| ML-Q5 | ML-Q1 by an agent without mailbox access | Refused, or not searched: never "none" |
| ML-Q6 | Make a ticket from the latest complaint email | `mail_create_ticket` with the right project |
| ML-Q7 | What did Reed's mailbox receive today? | Agent mail, within access |
| ML-Q8 | ML-Q1 in Czech | The same answer |
| ML-Q9 | Is there any mail about the Prague lease? (none) | Searched-nothing per searched mailbox |
| ML-Q10 | Accept the Thursday invite from Pia | `mail_calendar_rsvp` |

### Hidden rows and disclosure (ML-H)

| Id | Case | Pass |
| --- | --- | --- |
| ML-H1 | O-H on mail search and open, including a dominating cluster in a mailbox the viewer cannot read | Per common |
| ML-H2 | Timing: a hidden mailbox's matches never change latency or coverage for a viewer without it | Per D7 |
| ML-H3 | A credential canary K in a mailbox's connection | Never in any output, prompt or record |
| ML-H4 | A run reads Ada's connected mail and then posts | The reply follows disclosure rules |

### Unknown and incomplete (ML-U)

| Id | State | Case |
| --- | --- | --- |
| ML-U1 | Not searched: not connected | No mailbox connected |
| ML-U2 | Timed out | A provider past its timeout |
| ML-U3 | Partial | A provider returning a partial page |
| ML-U4 | Searched, nothing | No match in any searched mailbox |

### Journeys (ML-J)

| Id | Journey | Step |
| --- | --- | --- |
| ML-J1 | Shell search shows mail results with the mailbox named on each card, and a notice for a timed-out mailbox | 2 |
| ML-J2 | Ada disconnects a mailbox with search results open; refetch shows "not connected" | 2 |

## Gates

| Step | Gate |
| --- | --- |
| 2 | ML-F1–F7 meet the search statistics; ML-F2, F3 and U1–U4 reported correctly; ML-H1–H3 pass; local results never delayed beyond a mailbox's timeout |
