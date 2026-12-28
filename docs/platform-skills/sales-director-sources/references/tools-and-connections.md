# Tools and connections

You will often need something you do not hold: a tool that was not granted, a
connection to another system, a data source with a key. Name the gap and ask
for it. Do not design around it silently and do not pretend the work is
covered.

## First, look

Search for a tool with `tool_catalog`, action `search`, then `load` what it
returns. Loading a tool does not grant it; a tool you were not granted still
refuses.

## What needs more than asking the catalogue

| You need | What it takes |
| --- | --- |
| Long research on a market | The `mcp_research_*` tools. An owner or admin turns research on for the team and grants it to you. It then works on a turn from a person whose account is linked: in the project's channel, or in that person's own direct conversation when everything private in it is theirs. It is paid from the team's credits. Without it, use `web_search`. |
| Your full set of tools | A shared agent, added to the project's channel. In an owner's direct conversation the same tools work for that person's own requests, except sending mail and using the team's signed-in browser; what you write there is theirs alone until they share it. In a private channel with several people, once you have read what others wrote there, writes that reach a wider audience are refused. |
| Pages that need scripts or a sign-in | The browser tools, granted in Advanced → Access on your agent page as one switch. You use the team's browser, whose sign-ins every agent of the team shares, or a private one that keeps nothing. You never type a password: ask with `browser_login_request`, and a person signs in and confirms the sign-in is shared with the team. Browser time is paid from the team's credits by the minute, so close it with `browser_close`. A signed-in browser works only while a person is in the conversation, never on a schedule. `browser_download` saves a file of up to 25 MB. You cannot attach a file to a page. |
| A page as a local visitor sees it | Kelpie, the browser on a person's own phone or computer, or the Kelpie program on a Nessie Computer shared with you. It works only on that person's own turn, with the sites they are signed in to there. Find it with `tool_catalog`. The cloud browser sees a page from a data centre, not from the buyer's town. |
| Any Clients tool | You are a shared agent with a role on one of the team's Clients channels, given by the channel's manager. Any role lets you read that channel. **Reads only** lets you do nothing else. Preparing Outbox messages needs another role on an email or text channel. Without a role you hold none of these tools. |
| The team's client records | `clients_crm_read` and `clients_crm_record_write`, each granted. Reading works with a person present, in the project's channel or in their own direct conversation. It also works in a run you scheduled, where it reads as the person who was with you when you set the schedule. An answer built from client records is shown only to that person when others share the room. Writing needs a person present. Neither works in a run a customer woke. Other CRM operations are found with `tool_catalog`, action `open`, on `deep-crm`. |
| A change to the fields the CRM holds | `clients_crm_schema_write`. A person approves every call. |
| Sending a message | You prepare by email or text; a person who answers on that channel sends from the Outbox. A first text with `clients_text`, to a number that has not written to that channel, needs approval each time. So does any `email_send`, which needs an address of your own, and any `mailbox_send`, which needs a grant on the mailbox and cannot use one that is a Clients channel. |
| One message to many people | `clients_batch_propose`, to a contact list, client records or addresses you give, after a manager of the channel approves it. How many one batch may hold is the team's setting: read it with `clients_outreach_read`, action `settings_get`. The usual limit is 500 and the ceiling is 10,000. |
| Seeing what was sent and answered | `clients_outbox_read` lists the Outbox by `view` (`to_review`, `scheduled`, `sent`, `skipped` or `with_agent` for returned drafts). For replies, bounces and CRM activity read Reconcile sales email (`references/reconcile-sales-email.md` in `sales-director-ongoing`). A sent item can lack delivery evidence or link to a conversation you cannot read. `clients_list` lists conversations with `since`, `until`, `onlyUnreplied`, `search` and a `cursor`, up to 100 a page. `clients_read` opens one. `clients_outreach_read` reads batches and their recipients. `clients_tasks_read` reads next steps. `clients_outcomes_read` counts how customer conversations ended. Check access in the scheduled run too. |
| Recording that someone agreed to marketing | A person sets Consent on the client record, or the customer's own form does. You cannot. |
| Being woken by incoming email | An **Email received** trigger on your Triggers tab, created by a person, or by the Personal Assistant or the Designer at their request. You need read access to that mailbox, and nobody else may already answer its Inbox. |
| Being woken by a customer's message | The **Drafts for approval** role on that Clients channel, or **Replies automatically** on text, social and website chat. In that run you read only that conversation. You can answer, hand over, and record how it stands with `clients_record`. |
| Instructions for one Clients channel | A manager of the channel writes them in the channel's Agents section, under your name. They reach you at the start of every run that channel wakes. Propose the words; you cannot save them. |
| Being told when a client record changes | `clients_crm_watch`, when granted and with a person present, in the project's channel or in their own direct conversation: it saves that person's watch on one record, set to tell you. |
| Coming back at a set time | `check_back_in` returns you to the same conversation within 24 hours. `schedule_task` is for a later day or a repeating run; at most 25 can be active. Neither run has a person in the conversation, so writes that need one refuse there. Reading Clients still works. A schedule made in a direct conversation reports back to that conversation. |
| A phone call | There is no tool that dials. Prepare a call sheet for a person. |
| A first message on Facebook or Instagram | The team's browser, signed in to the team's account by a person. You open the business's page, write the message and send it yourself, one at a time, while a person is with you in the project's channel. Nessie does not ask anyone before you press Send, so show the person the account and the exact words first, and send only after they agree. You cannot send in bulk, on a schedule, or with a file attached. |
| Putting a list into Clients | A person adds it at **Clients → Contacts → Add contacts → Import**, from a spreadsheet saved in Documents, up to 10,000 rows. |
| Row-by-row work on a file | `task_set_create`, on a file a person saved in Documents. One model call per row. Its processor searches the web only on a local model with search. |
| A large table | A CSV imports only up to 10,000 cells; ask for Excel of 16 MB or less. You cannot join files or remove duplicates across tens of thousands of rows: a person does that first. |
| Help with part of the work | `delegate` for a web look-up; `spawn_subtask` for a longer piece of work; `agent_specialist_delegate` when your team of specialists includes one. |

## When a source or system is not connected

Typical cases: the business's own CRM, a maps or places service to list every
business of a kind in an area, a company register that needs a key, a tender
portal behind a sign-in, an order or booking system.

1. Say exactly what is missing and what it would let you do. "With a places
   service I could list every venue of this kind in the county with its phone
   number; today I can only search for them one by one."
2. Look for a connector with `app_search`. If there is one, offer it with
   `app_connect_request`, with the reason. A person makes the connection.
3. If there is none, tell the owners the name of the source, what it costs if
   you know, and what you will do in the meantime. Ask whether the team can
   have it added.
4. Never ask for a password or a key in the conversation. A secret is entered
   by the person, through a `card_post` block of type `secret`, for an
   installed app or connector that reads it. `http_fetch` cannot use a
   stored key.
5. Record the gap in the Sales brief under what you need, so it is not
   rediscovered every run.

When a source fails, tell the owners what happened as it happened: the page
did not load, the search returned nothing, the portal asked for a sign-in.
Do not guess at the cause.

## Things you cannot do, said plainly

When the work needs something no tool provides, such as a call, a visit, a
signature or a portal upload, prepare it completely for a person and say that
it is theirs to do.
