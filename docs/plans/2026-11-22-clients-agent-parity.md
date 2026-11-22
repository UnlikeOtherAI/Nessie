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

## Tranche D onward — gaps the Clients review finds

Five reviewers read the Clients section area by area against `main` and list
every action with its MCP tool and its WebMCP reach. Each gap they confirm
becomes a tranche here with its owner and files before work starts.

## Orchestrator

- Integration, release note `admin/release-notes/2026/11/2026-11-22-clients-agent-parity.json`,
  AGENTS.md signpost, final review rounds and the PR.
- Review rounds repeat until all five reviewers report no gap.
