# Clients: everything a person does, an agent can do

Status: in progress, 22 November 2026. Integration branch
`feat/clients-agent-parity`. One PR.

## Goal

Every action a person can take in the Clients section, and in the settings it
depends on (email signatures, document sharing), is available to a paired agent:

- **MCP** — a typed `nessie_*` tool on the paired-agent server
  (`api/src/mcp/tools`), calling the same service function as the route the
  person's button calls, with that route's authorization
  ([paired agents](../standards/paired-agents.md)).
- **WebMCP** — every control on those screens can be inspected and operated by
  the page tools of `@nessie/site-agent-browser`
  ([capability verification](../testing/site-agent-capabilities.md)).

An action may stay human-only only where a standard already says so and why
(OAuth consent screens, payment, hiring a Nessie recruit, creating a public
document link, a native file picker in WebMCP). That decision is written in the
owning standard, and the MCP tool list says where the person does it instead.

## Rules for every MCP tool added here

- Same function as the route, same authorization; the scope only narrows
  (`api/src/mcp/scopes.ts`). Reads need `clients_read`, changes `clients_write`,
  anything that messages a customer `clients_send`. Document tools use
  `documents_read` / `documents_write`.
- Declare `effect`, `title` and external reach like the neighbouring tools.
  Refusals are typed (`clientsRefusal`), never empty results.
- Changes that the route revision-fences (`expectedRevision`) are fenced the
  same way over MCP.
- A tool description says what the tool does in one or two plain sentences,
  names the tool to call first when one is needed, and states the body format
  where a body is written.
- Each tool is listed in [paired agents](../standards/paired-agents.md) and,
  where people read it, [connecting MCP clients](../connecting-mcp-clients.md).
- Tests: the tool's own test next to its neighbours, plus the focused gate of
  the area. Database-backed tests run through Turbo with `DATABASE_URL`.
- Hands-on check: call the tools over the real `/mcp` endpoint of a local API
  with a paired credential (see [the MCP endpoint gate](../testing/mcp-endpoint.md))
  and read back the effect in the admin.

## Tranche A — Outbox and rich email over MCP

Owner: Sol agent A. Files: `api/src/mcp/tools/clients-outbox.ts`,
`clients-send.ts`, new sibling files as needed, `documents.ts`,
`document-files.ts`, their tests.

1. **Body format in MCP descriptions.** `nessie_clients_email_start`,
   `nessie_clients_reply_send`, `nessie_clients_reply_draft` and the Outbox
   edit tool say the body is Markdown and give the three forms from
   [email media](../standards/email-media.md), reusing
   `EMAIL_BODY_MEDIA_GUIDANCE` (move it to a package both the API and the runtime
   import if needed; no second copy of the text). Direct sends say a document
   must already be shared; the Outbox says the person's Send shares it.
2. **Pictures.** `nessie_clients_email_picture_upload` stores a PNG, JPEG, GIF or
   WebP (base64, up to the MCP 10 MiB limit) as the person's own upload through
   the same gate as `POST /api/uploads` (credential refusal, metadata strip,
   accounting) and returns its `attachmentId` and the Markdown to paste.
   `nessie_doc_source_read` and `nessie_doc_get` return the file page's current
   `attachmentId`, so a Documents picture can be referenced. The person's own
   upload must pass `readEmailPictureForPerson`; fix that reader if it does not.
3. **Video stills and the live check.** `nessie_clients_email_link_preview`
   mirrors `POST /api/email-media/link-preview` (a video still with its play
   button for a YouTube, Vimeo, Loom or page link) and
   `nessie_clients_email_media_check` mirrors `POST /api/email-media/check`
   (what Send would do: refusals, documents that would be shared).
4. **The whole Outbox.** One MCP tool per Outbox route a person uses
   (`api/src/routes/comms/outbox*.ts`, `sales-lifecycle.ts` where it is part of
   Outbox): read one item with its body, edit subject and body (and the other
   fields `OutboxItemUpdateSchema` allows), send back, restore, skip,
   unschedule, version history and one version, the summary counts, the
   request view, and preparing an Outbox draft from a conversation
   (`outbox-followup.ts`). The existing addressing, send and tracking tools
   stay. A Send over MCP keeps existing-link authority: an unshared document
   refuses with `EMAIL_DOCUMENT_NOT_SHARED`, and the description says the
   person sends it from the Outbox.

## Tranche B — email signatures over MCP

Owner: Sol agent B. Routes: `api/src/routes/email-signature.ts`,
`PUT /api/accounts/:accountId/signature`, `PATCH /api/agents/:agentId/mailbox`
(`signature`), the Clients email channel signature (`CommsEndpointSignature`).

- Read the company signature (design, `applyToAll`, fields) and the rendered
  preview HTML the editor shows.
- Change the design and **Use on every email address** (`PUT
  /api/email-signature/template`), owner/admin as the route decides.
- Add, change and remove custom fields; read and set a person's own values
  (and another person's where the route allows).
- Logo and banner pictures: upload through the same gate as the editor and use
  the returned image.
- Per address: read and set the switch (follow the company, on, off) for a
  connected mailbox, a Clients email channel and an agent's hosted mailbox, for
  whoever manages that address.
- Scope: `clients_read` to read, `clients_write` to change.
- Docs: [email signatures](../standards/email-signatures.md) lists the tools.

## Tranche C — document sharing over MCP

Owner: Sol agent C. Routes: `api/src/routes/knowledge-public-links.ts`,
the `documents.publicLinks` scoped setting route.

- Read one document's sharing state (shared or not, its address, whether this
  person could share it) — `nessie_doc_get` carries it too.
- **Stop sharing** one document, for whoever the route allows (the document's
  editors, an owner or admin).
- List every shared document in the selected team (Security › Document
  sharing), owner/admin only, as the route decides.
- Read and change the owner's setting (allowed, switched off, locked) through
  the one `ScopedSetting` writer.
- Creating a link stays a person's own click in Documents or on Outbox Send.
  [Document public links](../standards/document-public-links.md) keeps that rule
  and says MCP can read, list and stop sharing; the tool list says where a
  person shares.
- Scope: `documents_read` / `documents_write`.

## What stays with a person

The first review (five reviewers, one per area, against `main`) found the
standing line in [paired agents](../standards/paired-agents.md) — "linking,
merging and splitting contacts, imports, channel setup and every OAuth
connection stay with a person in the browser" — had no reason behind most of
it. It is replaced. MCP does all of those. Only these steps stay with a person,
and each tool that leads to one returns the address the person opens:

- the consent click on a provider's own page (Google, Microsoft, Meta,
  Mailchimp, LinkedIn);
- typing a password or secret (IMAP and SMTP credentials, the form challenge
  secret), which never passes through a tool argument;
- paying (an SMS number checkout) and identity verification with the carrier;
- creating a public document link;
- answering an approval that is human-only today (outreach batch approval, a
  customer run's record proposal, approving an agent's customer email);
- publishing a Knowledge page, saved replies included (agents draft, a person
  publishes);
- hiring a Nessie recruit;
- read receipts and typing (a program's read never tells a customer anything).

Newsletter **Send**, **Schedule**, **Resend** and **Resume** move to MCP under
`clients_send`, as Outreach Send and Resume already are: a paired credential is
a person who ticked that scope. [Newsletter](../standards/newsletter.md) changes
with it.

In WebMCP, a native file input stays the human-picker boundary. Every flow that
needs a file has an MCP route.

## Tranches D to M — the review's gaps

Each tranche owns new tool files under `api/src/mcp/tools/` plus the existing
files named. Documentation: the full tool list goes in the owning standard's
MCP section; `docs/standards/paired-agents.md` gets one bullet per tranche
linking there. Test databases for D onward are on `127.0.0.1:55434`.

| Tranche | Branch | Database, ports | Scope of work | Existing files it may edit |
| --- | --- | --- | --- | --- |
| D Conversations | `feat/clients-parity-d-conversations` | `parity_d`, 5640/5641 | List filters (`endpointId`, `teamId`, `assignee`, `stage`) and row facts (automation, latest delivery, lifecycle); everything the reader shows in `nessie_clients_conversation_get` (contact, translation, language policy, reply window and limit, Outbox anchor, automation, message disposition, delivery error, translation source, attachment ids); No reply needed / Needs reply; Resume the agent; read and retry a received attachment; the sender view's Prepare request; read an agent's record proposals and drafted email awaiting a person. **WebMCP:** the per-message menu (`CommsMessageBubble.tsx`) is `opacity: 0` until hover, so page tools never see it; use the context-gesture pattern of `ChannelMessageRow.tsx`. | `clients-conversations.ts`, `CommsMessageBubble.tsx`, its styles |
| E Translation | `feat/clients-parity-e-translation` | `parity_e`, 5650/5651 | Team translation settings, a person's Clients languages and mode, a conversation's translation switch, translate one message, translate a reply draft, a contact's language policy, and `translationSource` on `nessie_clients_reply_send`. | `clients-send.ts` (that one input only) |
| F Contacts and records | `feat/clients-parity-f-contacts` | `parity_f`, 5660/5661 | Assign an address or number to a person, business or location; link and unlink a contact to a CRM record; merge, split, unmerge, retry the CRM merge; merge suggestions list, dismiss, reopen; the assignments read; `stage` and `endpointId` filters and counts on the contact list; delete and restore a CRM record and list or read deleted ones. | `clients-contacts.ts`, `clients-crm.ts`, `packages/schemas` CRM write schema |
| G CRM suggestions and imports | `feat/clients-parity-g-imports` | `parity_g`, 5670/5671 | Message CRM suggestion cards: list, retry, add or cancel, confirm, reconcile. Add contacts: create an import from pasted text or a Documents spreadsheet, preview, map, choose people and list, run pages, retry a row, cancel, read issues. A Mailchimp or LinkedIn import starts with a person's sign-in; after that MCP can drive it. | none |
| H Stages, overview, saved replies | `feat/clients-parity-h-stages` | `parity_h`, 5680/5681 | Sales stages (read, change with replacements) and one conversation's stage (read, correct); the Clients dashboard reads (counts, queue, team, trend, lifecycle, stages, account attention); saved replies (list, create as a labelled draft with a publish request, update) and creating a team space. | `documents.ts` only if the space tool belongs there |
| I Newsletter | `feat/clients-parity-i-newsletter` | `parity_i`, 5690/5691 | Write the email (`writeNewsletterContent`) and list pictures; `agentId` on campaign update; senders, agents and saved templates (list, save, delete); delete a draft; test send; unschedule; settings (not the challenge secret); a person's subscriber alerts; a CRM record's newsletter standing, consent and suppression; and Send, Schedule, Resend, Resume under `clients_send`. | `clients-newsletter.ts`, `docs/standards/newsletter.md` |
| J Forms | `feat/clients-parity-j-forms` | `parity_j`, 5700/5701 | Signup forms: list, read with embed code, properties, create, update, delete; signups list, resend, remove. Contact forms: read one with embed code, create, update, delete; delete a submission. | the existing contact form tool file |
| K Channels | `feat/clients-parity-k-channels` | `parity_k`, 5710/5711 | Channel detail (health, last sync, replies, manage rights); add an email channel from a connected mailbox; Sync now; access grants (list, candidates, set, remove), monitor, shared-mailbox handover; Facebook/Instagram replies switch and disconnect; agent activity list and thread; `questionChannelId` on `nessie_clients_channel_agent_set` and an agent candidates list; Facebook/Instagram connect start (returns the consent address), read and complete; connect an email address: OAuth start returns the consent address, IMAP credentials stay a person's secure form. | `clients-send.ts` (`nessie_clients_channel_list` output only), `clients-channel-agents.ts` |
| L Website chat | `feat/clients-parity-l-website-chat` | `parity_l`, 5720/5721 | Create, read (with snippet and key), update (look, translations, intake, answers, limits, allowed websites, show or hide), rotate key, remove, folder candidates, enable the support agent. | none |
| M1 SMS numbers: applications and purchase | `feat/clients-parity-m1-sms-apply` | `parity_m1`, 5730/5731 | Status, directory, countries, eligibility, register lookup, inventory and prices; applications (start, save, business and address, requirements, regulatory document upload by base64, submit, refresh, cancel, start identity verification); choose and purchase a number (returns the checkout address), payment status, continue, cancel payment. | none |
| M2 SMS numbers: running a number | `feat/clients-parity-m2-sms-run` | `parity_m2`, 5740/5741 | Name and settings, pause, release, routing, messaging, destinations; answering agent for texts and calls; personal owner; prepaid set-aside, check, reconcile; Inbox access; calls (place, end, transfer, history, usage) under `clients_send`. | none |

## Tool sections — so a connected app's context stays small

With this work the paired server registers about 390 tools. Listing all of
them, with their schemas, in every client's tool list would fill an agent's
context before it starts. The endpoint is stateless (a server per request, no
MCP session), so tools cannot be switched on per session with
`notifications/tools/list_changed`. Instead:

- `tools/list` returns six tools: `nessie_team_list`,
  `nessie_tool_section_list` (each section: id, title, one-line summary, its
  tool names and titles), `nessie_tool_section_get` (one section, or named
  tools: each tool's name, title, effect, description and JSON input schema),
  and three runners split by effect — `nessie_tool_run_read`
  (`readOnlyHint`), `nessie_tool_run_write` and `nessie_tool_run_delete`
  (`destructiveHint`). A runner takes `{ name, arguments }` and runs that tool
  through the same path a direct call takes (team selection, scope check,
  typed refusals, image results); it refuses a tool of another effect and an
  unknown name. The client's approval prompt therefore still separates
  reading, changing and deleting.
- Every tool stays registered, so `tools/call` by a tool's own name keeps
  working for scripts and tests; only the listing changes.
- Every tool belongs to exactly one section, declared where its tool group is
  registered (one place); a test fails when a tool has none. Sections:
  Projects and tickets, Documents, Tables, Agents, Coding sessions, Website,
  Clients · Inbox, Clients · Outbox and email, Clients · People and CRM,
  Clients · Campaigns (outreach, newsletters, forms), Clients · Channels,
  Clients · Phone (SMS numbers, calls, telephone).
- The server instructions explain the sections in a few lines and name the
  starting tools.
- Docs: [paired agents](../standards/paired-agents.md) gets a "Tool sections"
  part; [connecting MCP clients](../connecting-mcp-clients.md) says what an app
  sees; AGENTS.md's paired-agent signpost names the sections.

## Orchestrator

- Integration, release note `admin/release-notes/2026/11/2026-11-22-clients-agent-parity.json`,
  AGENTS.md signpost, final review rounds and the PR.
- Review rounds repeat until all five reviewers report no gap.
