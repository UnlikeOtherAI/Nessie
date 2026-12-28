# Connecting ChatGPT, Claude and other MCP clients to Nessie

Nessie is a remote MCP server. A program you connect works in Nessie **as
you**: it reaches exactly the boards, tickets and documents you can reach in
the teams you allow it into, never more. Publishing a document needs an
approval: yours, or the program's if you also let it decide approvals for you.

The server address on the hosted service is:

```text
https://nessie.works/mcp
```

`https://api.nessie.works/mcp` is the same server at its API origin, which is
what Settings › Security › Nessie MCP shows and what the discovery documents and
directory listings name; either works. The short address is proxied to the
API, which names it back as the resource, so a client given it signs in
normally ([paired agents](standards/paired-agents.md) → "Discovery"). A
self-hosted deployment's address is its own API origin's `/mcp`.

On the shared browser address, select **Continue in browser** and choose the team to connect.
Teams are grouped by organisation and show their UnlikeOtherAI picture or initials.
If you need to sign in again, complete sign-in to open the pending permission request for the team you picked.
Review the program, team and return address before choosing **Allow**.

Every client below signs in the same way. It opens Nessie in your browser, you
see **Connect a program** on your Security page (Settings › Security ›
Nessie MCP), you choose what it may do, and you press **Allow**. The program is
then listed under Nessie MCP, where you can open it and revoke it at any time.

The authorization server behind this is described in
[the paired-agents standard](standards/paired-agents.md) → "Two ways in, one
decision". This page is only about connecting.

When adding a team, a program with **Read selected mailboxes** can also be given specific mailboxes in that team. Leave them unticked to add the team without mail. With **All my teams**, use **Approve separately** in that team's program details when it needs its own sign-in or mailbox consent.

Existing connections from before team consent was introduced need to pair again. Start from your program to review the new team choice.

## Before you connect

- **Choose its teams.** Leave **All my teams** off to connect only the current
  team — the approval screen notes how many other teams are excluded while it
  is off. Turn **All my teams** on to reach every eligible team you can access,
  including teams you join later (each organisation's pairing policy still
  applies). Under Settings → Security → Nessie MCP, the table shows **All my
  teams** or the connected team names; open your program to add the current
  team or switch to its home team to enable all teams. Call `nessie_team_list`
  to list connected teams (with `teamAccess`: `all`, `selected`, or `fixed`)
  and `nessie_team_target` with an id for the team endpoint and runner
  arguments.
- **Document access needs an SSO sign-in.** On a deployment that signs its
  model calls, granting the document permissions requires that you signed in
  to Nessie through UnlikeOtherAI. The consent screen says so if it applies.
- **An organisation can turn this off.** Admin › Security › Programs signed in
  as people holds the switch, and lists every connection in the organisation.

## ChatGPT

At [chatgpt.com/plugins](https://chatgpt.com/plugins), select the plus
button, then **Add custom MCP server**. Whether the option is there depends on
the plan and, in a company workspace, on its admins; OpenAI moves these menus
often, so check
[OpenAI's current steps](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt)
if they look different. Fill it in with:

- **Name:** Nessie
- **Connection URL:** `https://nessie.works/mcp`
- **Authentication:** OAuth. Nothing else is needed: ChatGPT registers itself
  with Nessie automatically.

Confirm the warning about custom servers and select **Create as a plugin**.

ChatGPT then sends you to Nessie to allow it, and scans the tools. Reading
tools are marked read-only; ChatGPT asks before running anything that changes
a ticket or a document.

When a connected app opens a T3 Code session, your Nessie Computer loads the
first page of messages. An up-to-date Nessie Computer gives that read up to
30 seconds, with additional time for the request and reply to travel.

### The Nessie app in ChatGPT

The ChatGPT app connects to `https://api.nessie.works/mcp/chatgpt`. Its 401
names `/.well-known/oauth-protected-resource/mcp/chatgpt`. Use the shared
[registration, authorization and token endpoints](standards/paired-agents.md#oauth-21-authorization-code-with-pkce--chatgpt-claude-claude-code). Send the full ChatGPT
resource URI at authorization. Code exchange and refresh keep that audience
when the client omits `resource`. The API checks the audience on every call.
Connecting to the general or team MCP endpoints requires a separate grant.

The ChatGPT resource supports read and write scopes for boards, documents and
Clients, and a separate read permission for Dev session summaries. Omitting
`scope` requests board, document and Clients reads. A client requests writes
and `coding_sessions_read` by name, and the person chooses which to allow.

## Claude (claude.ai and the Claude apps)

Customize › Connectors › **Add custom connector**, with the URL
`https://nessie.works/mcp`. Leave the OAuth client fields empty, and if Claude
asks how it should identify itself choose **Register automatically**. On a
Team or Enterprise plan an Owner adds the connector once under Organization
settings › Connectors, then each person connects it with their own account.
Anthropic's guide:
[custom connectors](https://claude.com/docs/connectors/custom/remote-mcp).

## Claude Code

```bash
claude mcp add --transport http nessie https://nessie.works/mcp
```

Then run `/mcp` in a session and choose to authenticate; Claude Code opens the browser for you. Do not pass an
`Authorization` header — Claude Code reports a rejected header as a failed
connection instead of signing in.

## Codex

```bash
codex mcp add nessie --url https://nessie.works/mcp
codex mcp login nessie
```

## Agents with no browser

A CLI agent that cannot open a browser uses the device grant instead: it calls
`POST /mcp/auth/device`, prints a link and a short code, and you allow it on
the same Programs page. The protected-resource document at
`/.well-known/oauth-protected-resource` names those endpoints under
`x-nessie-device-authorization`.

## What a connected program can do

### Review approvals

Ask your client to request `approvals_read` to list and inspect requests waiting
for you in its selected team. On the connection screen, select **Read your
approvals**. If you also want the client to approve or decline requests on your
behalf, request `approvals_write` and select **Decide approvals for you**. Both
permissions start unchecked, even when the connection has inherited access.

Find the tools in the **Approvals** section. List requests with
`nessie_approvals_list` and inspect the frozen target with `nessie_approval_get`.
Use `nessie_approval_decide` after reviewing the request. Pass the reviewed
`expectedVersionId` for a document draft to catch a change. An approval can
publish a document, resolve an AGENTS.md or personality.md draft, or release
the requested action. For direct reconciliation, grant `agents_write` too and
call `nessie_agent_core_reconcile` with the reviewed published and draft version
IDs to choose `use_draft` or `keep_published`. For a Finance proposal, review its
intent and pass `expectedIntentHash` with any required confirmation. For an
outreach batch, review its preview and pass the `outreachRevision` it showed.

Reconnect to grant either permission to an existing client. Revoke the
connection in **Your settings › Security › Nessie MCP** to withdraw its access.

### Ask about email

From **Clients › Mailboxes**, open the AI app setup in **Your settings ›
Security › Programs**. Connect Nessie's MCP address from your app. On the
Nessie approval screen, choose mail access and tick each address you want the
app to read in this team. A program can search those mailboxes automatically
until you revoke it. It can keep answers it already received.

For a mail-only connection, clear the other permissions on the approval
screen. In Codex you can request just the mail permission at sign-in with
`codex mcp login nessie --scopes mail_read`. You still choose the addresses
in Nessie.

Try “Which of Work and Support received the revised quote? Tell me who sent
it, when it arrived, and which mailboxes you checked.” The program can search
the selected Gmail and IMAP accounts together and open matching conversations.
It can tell you when a mailbox needs attention or older pages remain.

If Support is available to you only through **Clients › Channels**, grant
the separate Clients read permission to ask about its customer conversations.
That permission covers the Clients data you can read in the team. To stop
a program, open it in **Programs** and revoke its credential.

### Workspace tools

Start a conversation with something like “List my Nessie projects.” A
connected app sees only the discovery and runner tools. The connection's
instructions name every section in one line each. `nessie_tool_section_get`
with the `projects` section returns its skill (what the section is for, where
each id comes from, its rules) and its tools by name, title and effect, and
with `tools: ["nessie_project_list"]` it returns that tool's inputs.
`nessie_skill_get` reads a skill with the inputs of the tools it names. The app passes
the name and its arguments to `nessie_tool_run_read`. Changes and deletions
use `nessie_tool_run_write` and `nessie_tool_run_delete` respectively.
Scripts can also call a tool by its own name. See
[Tool sections](standards/paired-agents.md#tool-sections).

- **Teams:** `nessie_team_list` names the teams this connection can reach. For
  a connection to several teams, pass the selected `teamId` on the runner call
  or as a direct tool argument.

- **Finding tickets:** `nessie_task_search` finds tickets by words, in any
  language, in the title, description, comments or custom field values, by a
  ticket's number or key (`42`, `ERP-42`), its id or a mirrored ticket's key,
  and by project, board,
  status, priority, assignee, type, epic or an epic's tickets. Each result is a
  short card; `nessie_task_get` reads the full ticket, including the linked
  documents you can read. Results come 25 at a time (up to 50); pass
  `nextCursor` back to read the next page. A cursor works only for the
  connection that received it.
- **New board.** In a project you can change, ask your paired app to create
  a board or copy another board’s columns and ticket types. On `/mcp`, run
  `nessie_board_create` with `nessie_tool_run_write` and `boards_write`.
  Pass `projectId`, `name`, a fresh UUID as `idempotencyKey` and optionally
  `copyFromBoardId` from an active board in the same project. If the reply is
  lost, retry with the same arguments, connection and team. The result includes
  a link when the board is active and the team address resolves. A retry
  reports if the board was archived or deleted.
- **Tickets:** `nessie_project_list` → `nessie_board_list` →
  `nessie_board_get` for a board's columns, ticket types and epics. It lists
  no tickets; `nessie_task_search` finds them, by board or by words. Then
  `nessie_task_create`, `nessie_task_update`,
  `nessie_task_move`, `nessie_task_assignee_list` and `nessie_task_assign` (person, agent or null to unassign), comments, files, labels, ticket types, checklists and evals (`nessie_task_evals_read`, `nessie_task_evals_write`: how a ticket is judged done, as tick boxes with a description and links). Assignees come from the current selected-team directory and accessible agents; assignment uses the same provider write-back and refusal rules as the ticket dialog.
- **What a ticket waits for:** `nessie_task_dependency_list` reads the tickets a
  ticket waits for and those that wait for it. `nessie_task_dependency_update`
  adds or removes one or many tickets via `addTaskIds` and `removeTaskIds`.
  A ticket cannot wait for itself, and a dependency that would close a circle is
  refused with the tickets the circle runs through. If one ticket in a call is
  refused, none is added.
- **Project abbreviations:** the letters in front of a ticket's number. Set
  `abbreviation` in `nessie_project_create` or `nessie_project_update`. Leave it
  out when creating and Nessie picks one from the name. No two projects in a
  team share one.
- **Documents on a ticket:** `nessie_task_document_link_add` links a document
  or folder you can read to a ticket you can change. It needs both the
  `boards_write` and `documents_read` permissions. If people in the ticket's
  project cannot read the document, nothing is linked: the program tells you to
  open the ticket, choose **Link document or folder** under Documents and choose
  **Make a copy**, because everyone in the project can read a copy. Remove a
  link from the ticket in Nessie.
- **Documents:** `nessie_space_list` → `nessie_doc_list` (short page summaries,
  100 per page and up to 200; pass `nextCursor` back with the same `spaceId`
  and `limit`), then `nessie_doc_get`, `nessie_doc_create`,
  `nessie_doc_update` (drafts), and `nessie_doc_publish`, which asks you to
  approve publishing. Use `nessie_doc_file_create` to upload a file to a
  Documents space. Its `archiveMode` can keep a ZIP, unpack it into a sibling
  folder, or import a `.wf.zip` as an editable wireframe. A document created
  without naming a space goes to your own My Docs. See
  [archive upload modes](standards/document-agent-editing.md#document-editing-through-webmcp-and-mcp).
- **Finding documents:** `nessie_doc_search` finds documents you can read by
  what they say, in every space or one. `nessie_doc_versions` lists a
  document's versions, newest first, 50 per page, and `nessie_doc_get` with a
  `versionId` reads an earlier one. List and version cursors work only for the
  connection that received them, for ten minutes. See
  [document search and history](standards/document-search-and-history.md).
- **Document sharing:** `nessie_doc_public_link_get` reads a document's sharing
  state and existing URL. `nessie_doc_public_link_revoke` stops sharing when
  you have permission. Organisation owners and admins can use
  `nessie_doc_public_link_list` for the selected team and
  `nessie_doc_public_links_policy_get` / `nessie_doc_public_links_policy_set`
  for the organisation or team policy. Create a link from the document's
  **Share** dialog or by sending a prepared email in **Clients › Outbox**.
- **Spreadsheets:** `nessie_sheet_create`, `nessie_sheet_export`.
- **Tables:** `nessie_table_list` → `nessie_table_describe`, then
  `nessie_table_query` to read rows. A program adds, changes and restores rows
  and columns through `nessie_tool_run_write`, and removes them through
  `nessie_tool_run_delete`. A call on the wrong one is refused with the name of
  the right one, and changes nothing.
- **Clients:** `nessie_clients_conversation_list` → `nessie_clients_conversation_get`,
  then notes, claiming, assigning and closing conversations; contacts and
  contact lists and contact form submissions. **Message customers** — replying, or a
  first email or text — is its own permission and starts unticked; a program
  can only reply on a conversation assigned to you, so claim it first.
- **Message CRM suggestions and Add contacts.** Start with
  `nessie_clients_crm_suggestion_list` on a conversation to act on a card. Use
  `nessie_clients_import_create` to stage contacts, including from an uploaded
  CSV or XLSX. Then map the columns, choose people and a contact list, confirm
  and run the import. For Mailchimp or
  LinkedIn, open the address from `nessie_clients_import_source_connect` and
  sign in before the agent stages the contacts. See the tools for
  [CRM suggestions](standards/clients-crm-message-suggestions.md#mcp) and
  [contact imports](standards/comms-contact-lists.md#mcp).
- **Signup and contact forms:** Start with `nessie_newsletter_signup_form_list`
  or `nessie_contactform_list`. A connected program can create and edit forms,
  get the embed code or hosted link, and manage signup or submission rows.
  Resending a signup confirmation needs **Message customers** permission.
  Enter challenge keys yourself in Clients › Newsletter › Settings.
  [Signup form tools](standards/newsletter.md#signup-forms-over-mcp) ·
  [Contact form tools](standards/contact-forms.md#mcp).
- **Outbox:** `nessie_clients_outbox_list` finds drafts, and
  `nessie_clients_outbox_item_get` opens one with its revision.
  `nessie_clients_outbox_update` saves the subject and body for review.
  `nessie_clients_outbox_followup_prepare` prepares an email or SMS reply to
  the latest customer message for review.
  Sending or scheduling needs **Message customers** permission. If a
  document needs to be shared, open the draft in **Clients › Outbox** and
  choose **Send**, or share the document first in **Documents**.
  [Outbox tool list](standards/clients-outbox.md#mcp)
- **Files and pictures:** Use `nessie_clients_file_upload` for an attachment
  ID to pass when starting an email or replying. Email-ready picture uploads
  and `nessie_clients_email_link_preview` return Markdown to paste into a draft.
  `nessie_clients_email_media_check` checks the pictures and document links
  before review. [Pictures, videos and documents in email](standards/email-media.md)
- **People:** `nessie_clients_contact_list` filters by lifecycle stage or channel,
  and `nessie_clients_contact_get` reads a contact's identities and revision.
  With Clients write permission and channel-manager access, a paired program
  can assign addresses or numbers, link or unlink records, merge or split contacts,
  and dismiss or reopen suggestions. See the [contact tools](standards/comms-contacts.md#mcp).
- **Sales stages, dashboard and saved replies:** Read the dashboard and Inbox
  menu with `nessie_clients_overview_get`. Update the team’s stage list with
  `nessie_clients_sales_stages_update` or correct one conversation’s stage with
  `nessie_clients_conversation_sales_stage_update` using the version or
  generation from its read tool. Use `nessie_clients_saved_reply_list`,
  `nessie_clients_saved_reply_create`, `nessie_clients_saved_reply_update` and
  `nessie_clients_saved_reply_import` to work on reusable replies in a team space.
  Use `nessie_space_create` if you
  need a team space. A person publishes a reply before it appears in the
  [composer picker](standards/clients-saved-replies.md#mcp).
- **Website chat** — create a chat with `nessie_clients_website_chat_create` or
  find an existing one with `nessie_clients_channel_list`. Use
  `nessie_clients_website_chat_get` for its HTML embed snippet and current
  revision. A channel manager can change the design, intake, allowed websites,
  answer folders and reply settings. Open Clients → Channels in Nessie to see
  the chat and its install status. [Website chat tools](plans/2026-10-16-website-chat/api.md#mcp)
- **Newsletter:** Use `nessie_newsletter_campaign_list` to find a campaign or
  `nessie_newsletter_campaign_create` to start a draft or
  `nessie_newsletter_campaign_duplicate` to copy a campaign. You can write the email,
  start it from one of Nessie's designs (`nessie_newsletter_design_list`, then
  `nessie_newsletter_design_use`) or from a saved template or another campaign
  (`nessie_newsletter_content_start`), change it a block at a time
  (`nessie_newsletter_content_edit`), set the team's brand with
  `nessie_newsletter_settings_update`, choose a follow-up agent, manage templates
  and read reports. Grant **Message
  customers** to allow test sends, Send, Schedule, Resend and Resume under
  your access. The [newsletter tool list](standards/newsletter.md#paired-mcp-programs)
  explains audience review and the browser step for entering a form challenge secret.
- **Clients Inbox:** Filter by channel, assignee or CRM stage. Use
  `nessie_clients_sender_get` for a sender’s history and
  `nessie_clients_conversation_tickets_list` for a conversation’s linked tickets,
  and `nessie_clients_conversation_ticket_draft` then `_ticket_create` to make one.
  Read received files, images and drafts awaiting you. Change whether a message
  needs a reply or ask the channel agent to prepare one. Open the tool’s review path in
  Nessie to decide a proposal or approve an email. Resuming automatic replies
  requires **Message customers**. [Clients conversation tools](standards/clients-conversations.md#mcp)
- **Clients channels:** Start with `nessie_clients_channel_list` or
  `nessie_clients_channel_get` to check sync, reply status and permissions.
  A connected program can add a connected mailbox, sync or disconnect channels
  you manage, and configure access, monitors and agents. It can read agent
  activity on channels you can see. For Meta and personal mailbox
  sign-in, open the consent address the program gives you. Enter an IMAP or
  SMTP password in the secure email form.
  [Channel management](standards/clients-mailbox-enrollment.md#mcp), [Meta and channel agents](standards/clients-meta-channels.md#mcp), [mailbox sign-in](standards/connected-mailboxes.md#mcp).
- **SMS numbers and calls.** Use the SMS directory to find the number and its
  current revision. Programs can manage numbers, responders, destinations,
  Inbox access and prepaid credit with the same permissions as in Clients.
  Setting aside or settling prepaid credits and placing or transferring a call
  need **Message customers**.
  [SMS number tools](plans/clients-sms-implementation.md#running-an-sms-number-over-mcp)
  and [call tools](standards/voice-calling.md#phone-calls-over-mcp).
- **Telephone profile:** A program can read your profile, change who can see
  your number or remove it. To verify a number, open the link it returns and
  enter the SMS code in **Your settings › Profile**.
  [Telephone profile tools](standards/voice-calling.md#telephone-profile-over-mcp)
- **Agent telephone voice:** Use `nessie_agent_telephone_models_list` to see
  available telephone models and voices. A program with **Create and change
  agents** can save a choice for an agent you can edit.
  [Telephone voice tools](standards/voice-calling.md#agent-telephone-voice-over-mcp)
- **Agents:** `nessie_agent_list` and `nessie_agent_get` read the agents you
  can see, and `nessie_agent_team_get` reads which sub-agents an agent hands
  work to. With **Create and change agents**, which starts unticked,
  `nessie_agent_create` and `nessie_agent_update` shape an agent (name, job,
  instructions, personality, model level and thinking, reasoning effort,
  working context, call voice, to-dos, default run credit cap),
  `nessie_agent_sub_agent_hire` gives one a ready-made sub-agent such as the
  low-cost web Researcher, and `nessie_agent_sub_agent_set` /
  `nessie_agent_sub_agent_remove` connect and disconnect agents you may edit.
  `nessie_agent_get` names the agent's `AGENTS.md` and `personality.md`
  pages, which `nessie_doc_source_read` and `nessie_doc_source_update` read
  and save. A saved draft leaves the published instructions in use. Review
  `pendingDrafts` in `nessie_agent_get` when it reports `coreState: draft_pending`.
  Give the person the returned `aboutPath` to review the exact draft, choose
  which version to use and confirm in Nessie. Both versions stay in history.
  A paired app cannot make this choice.
  The same connection changes an agent's skills
  (`nessie_agent_skills_get` / `_set`), memory switch
  (`nessie_agent_memory_get` / `_set`), team conversations
  (`nessie_agent_channels_list`, `nessie_agent_channel_add` / `_remove`),
  triggers (`nessie_agent_triggers_list`, `nessie_agent_trigger_create` /
  `_update` / `_delete`), tools and cloud browser
  (`nessie_agent_access_get` / `_set`) and computers
  (`nessie_agent_computers_list`, `nessie_agent_computer_access_set`), each
  with the same standing the agent's page asks for. An agent it creates is
  yours. Trigger results include their saved visibility and a link to their page.
  To change an existing trigger between Private and Team-wide, open that link in
  Nessie. Its portrait, transferring it, deleting it, mailbox and app grants and
  a webhook's signing secret stay in Nessie. A platform super user's
  connection can also read the agents Nessie offers every team
  (`nessie_agent_template_list`, `nessie_agent_template_get`) and save a
  working copy of one (`nessie_agent_template_save`), whose safety check then
  starts; publishing it stays a press in Nessie
  ([agent templates](standards/agent-templates.md)). `nessie_agent_package_export`
  reads an agent you may change, with its sub-agents, as a package: its
  instructions, settings, tools, documents and checklists, and nothing it
  gathered while working.
- **Clients translation:** Read team settings with
  `nessie_clients_translation_settings_get`, then use the
  [Clients translation tools](standards/clients-translation.md#mcp) to manage
  languages and translate messages or reply drafts. Sending a translated
  reply uses `nessie_clients_reply_send` with the translated body and
  `translationSource` for the original text and its language tags.
- **Email signatures:** Start with `nessie_clients_signature_get` to read the
  company design and custom fields. An owner or admin can save the design with
  `nessie_clients_signature_template_set`, upload its logo or banner with
  `nessie_clients_signature_picture_upload`, and manage fields with
  `nessie_clients_signature_field_create`, `nessie_clients_signature_field_update`
  and `nessie_clients_signature_field_delete`.
  Use `nessie_clients_signature_values_get` and `nessie_clients_signature_values_set`
  for your details. Use `nessie_clients_signature_address_get` to preview an
  address and `nessie_clients_signature_address_set` to change its switch if
  you manage that address. See [email signatures](standards/email-signatures.md#paired-mcp-tools).
- **Outreach and templates:** `nessie_clients_outreach_list` and
  `nessie_clients_template_list` lead to drafts, batch field values, Review,
  delivery reports, reusable wording, translations and WhatsApp approval
  submission. Sending or resuming a batch needs Message customers permission
  and its exact reviewed revision.
- **SMS numbers** use `nessie_clients_sms_directory` to find applications and
  `nessie_clients_sms_inventory` to read available numbers and prices. An
  organization admin can prepare and submit an application, then use
  `nessie_clients_sms_number_purchase` to open checkout with `clients_send`.
  The person completes checkout and any carrier identity verification.
  [SMS acquisition tools](plans/clients-sms-implementation.md#sms-acquisition-over-mcp)
- **Customer services:** `nessie_clients_service_channels_list` discovers
  channels whose services you can manage. Use the channel’s Services rules to
  list, save, pause, resume or remove definitions.
  [Customer service tools](standards/clients-services.md#mcp)
- **CRM and photos:** `nessie_clients_crm_catalog_get` discovers the selected
  team's native objects; schema and record list/get/create/update tools expose
  typed fields, including opening hours. Fields, relationships and notes use the
  same services as Clients. The paired program can also list and read deleted
  records, soft-delete a record or restore it with the current revisions and
  explicit confirmation. `nessie_clients_crm_record_confirm` answers an exact
  sealed record confirmation; `nessie_clients_crm_decision_list/get/answer`
  reaches native CRM decisions under the current person's role and requester
  checks. The Approvals section uses separate, opt-in decision permissions.
  `nessie_clients_task_*` handles operational follow-ups and
  `nessie_clients_crm_watch_*` the granting person's record watches. Internal
  agents discover DeepCRM's native tools and typed Clients product actions in
  the signed-in person's UOA team. A photo task needs
  a model that can read images; [the verification journey](testing/clients-mcp-photo.md)
  checks the saved typed data instead of trusting a completion message.

## When it stops working

- **"Connect Nessie again."** The program went 90 days without using the
  connection, the connection was revoked, or you used "sign out everywhere".
  Each use starts the 90 days again. Remove Nessie from the program and add it
  again.
- **"This connection request has expired or was already answered."** You took
  longer than ten minutes to decide, or the link was used. Start connecting
  again from the program.
- **A tool says a permission is missing.** The program asks for what you did
  not tick when you allowed it. Revoke it under Programs and connect again,
  ticking that permission. A program connected before Clients was available
  has no Clients permissions; connect it again to add them.
- **A tool answers that an argument does not fit.** The answer
  (`MCP_TOOL_INPUT_INVALID`) names the tool and each parameter at fault, such
  as a date where a date and time is required, and says which section to read
  it in. The program reads the tool's inputs with `nessie_tool_section_get` and
  tries again; the refused call changed nothing.
- **Only one team appears in `nessie_team_list` (`teamAccess: "selected"`).**
  The program was approved for a single team (the default when **All my teams**
  is left off). Open **Your settings › Security › Nessie MCP** in the team
  where you connected it and turn on **Allow all teams**, switch to each
  additional team to add it individually, or reconnect and enable **All my
  teams** on the approval screen. If an organisation has turned off program
  pairing under **Admin › Security › Nessie MCP**, its teams stay excluded
  while permitted teams remain available.
- **"This connection can no longer reach the team …"** You left that team, or
  UnlikeOtherAI no longer lists you in it. The connection's other teams keep
  working; connect again to add the team back.

## Finding Nessie without the address

An agent that only knows the domain can read
`https://nessie.works/.well-known/ai-catalog.json` (MCP Server Cards) or
`https://nessie.works/llms.txt`; Nessie is also `works.nessie/nessie` in the
official MCP Registry. What each document says, and how the ChatGPT and Claude
directory listings are submitted, is in
[MCP directory submissions](mcp-directory-submissions.md).

## A connection fails after approval

Start connecting again from the same app. For Claude Code, complete sign-in
on the computer running Claude Code: its localhost callback is a listener
on that computer. Claude's hosted connector returns to its registered HTTPS
callback. A temporary authorization-service outage does not consume an
unexpired code; clients can retry the token exchange. Once the code expires,
start a fresh connection.
