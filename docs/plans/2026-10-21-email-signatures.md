# Company email signature

One organisation-wide signature template, admin-managed, appended to outgoing
email wherever a mailbox turned it on — human sends and autonomous agent sends
alike. The contract types live in `packages/schemas/src/email-signature.ts`;
this document is the agreement between the admin UI and the server work.

## What a person gets

- **Admins** author one company signature on
  `/admin/email-addresses?tab=signature`: a WYSIWYG editor (Visual) with a Raw
  text view, merge fields written `{FULL_NAME}`-style, a picture via the
  ordinary image upload, and a field manager where a label ("Mobile phone")
  becomes a key (`{MOBILE_PHONE}`) automatically. Editing the template changes
  every signature in the company at the next send — agent mailboxes included.
- **Each email address** (team connected mailbox, Gmail account, hosted agent
  mailbox) carries a *Use the company signature* switch, and a choice for
  autonomous agent replies: sign with a chosen **person's** contact details
  (picked in the shared avatar dropdown), or sign as the **agent** with an
  editable subtitle ("Your AI colleague — yes, really").
- **Each person** fills the form the fields define — their position, phone,
  whatever the admin added — once, on Your settings › Account; an admin can
  fill them for the chosen contact person on the mailbox page.
- **Composing** mail by hand (`/mail` compose) shows a *Company signature*
  switch defaulting to the mailbox's setting, so one email can leave it off.

## Resolution rules (renderer contract)

- Markdown in, `multipart/alternative` out: the stored template is Markdown;
  the server renders HTML (sanitized with `sanitizeEmailHtml`) plus a plain-text
  fallback, appended after the message body with a `--` separator line in the
  text part.
- `{FULL_NAME}` and `{EMAIL}` resolve automatically. Every other key reads the
  sender's stored value.
- Human send → the sender's own values. Autonomous agent send → the mailbox's
  `agentIdentity`: `person` uses `contactUserId`'s values; `agent` maps
  `FULL_NAME` → agent display name, `POSITION` → `agentSubtitle` (or the
  localized default), `EMAIL` → the sending address, all other fields empty.
- A rendered line whose every merge field came back empty is dropped whole.
- The signature is snapshotted **once, where the body is fixed** (queue time /
  draft-compose / reply-claim), so approval previews, fingerprints and retries
  all carry the same bytes.

## Division of work

**UI (orchestrator, this branch):** everything under `admin/` — the signature
tab, the editor with Visual/Raw, field manager, previews, the reusable
`IdentitySelect` avatar dropdown, the mailbox signature section on the account
page and the agent mailbox section, the Your settings form, the compose
switch, the `emailSignatures` i18n namespace in all seven locales, fixtures
and headless screenshots.

**Server (backend branch):**

1. **Prisma.** `EmailSignatureTemplate` (one row per organisation;
   `bodyMarkdown`, `updatedAt`, `updatedById`), `EmailSignatureField`
   (org-scoped; `key` unique per org, `label`, `position`; seed `POSITION` and
   `PHONE` on first read), `EmailSignatureValue` (org + user + field key →
   value), and mailbox signature settings for the three mailbox kinds
   (`MailboxConnection`, `CommsConnection`, `AgentMailbox`) — one settings
   store keyed by mailbox kind+id is fine; defaults are
   `DEFAULT_MAILBOX_SIGNATURE_SETTINGS`.
2. **Routes.** `GET /api/email-signature` (`SignatureOverviewSchema`, any org
   member), `PUT /api/email-signature/template`, `POST
   /api/email-signature/fields`, `PATCH|DELETE
   /api/email-signature/fields/:fieldId` (org owner/admin; deleting a field
   deletes its values), `GET|PUT /api/email-signature/values/:userId` (self,
   or org owner/admin). `GET|PUT /api/accounts/:accountId/signature`
   (`MailboxSignatureSettingsSchema`) following the `mail-sync` precedent in
   `api/src/routes/accounts.ts:171` for `mailbox` and `comms` accounts.
   Hosted mailboxes: include `signature: MailboxSignatureSettings` on the
   agent-mailbox read and accept it on `PATCH /api/agents/:agentId/mailbox`
   (`packages/schemas/src/agent-email.ts`). Audit writes mirror
   `mail.sync.settings.updated`.
3. **Renderer.** `packages/team-admin/src/email-signature.ts`:
   `resolveEmailSignature(tx, { organizationId, sender })` where sender is
   `{ kind: 'user', userId, address }` or `{ kind: 'agent', agentId,
   displayName, address, settings }` → `{ text, html } | null`. Markdown →
   HTML with a pinned library (match repo conventions; sanitize with
   `sanitizeEmailHtml`), line-dropping per the rules above, `{KEY}`
   substitution via `signatureTemplateKeys`. **Template images:** the editor
   stores ordinary `/api/attachments/<id>` references (auth-gated — a
   recipient's mail client could never load them). Saving the template
   publishes each referenced attachment through a mirror table
   (`EmailSignatureImage`: random uuid → attachmentId, org-scoped; rows whose
   attachment the template no longer references are removed), served without
   authentication at `GET /api/email-signature/images/:imageId` via the one
   `FileService` chokepoint. The renderer rewrites each
   `/api/attachments/<id>` to `<public API origin>/api/email-signature/images/<uuid>`
   in the outgoing HTML; publishing is the admin's deliberate act of saving
   the template, so only what the company signature shows becomes public.
   *Since amended:* a picture of at most 512 KB (1 MB per email) now rides
   inside the email as a `cid:` inline part instead; only larger ones keep the
   public address. The authoritative rule is
   [the standard](../standards/email-signatures.md).
4. **MIME.** `packages/agent-mail/src/mime.ts` `buildOutboundMime`: optional
   `html`, emitting `multipart/alternative`, nested inside `multipart/mixed`
   when attachments exist. Gmail's builder already accepts `bodyHtml`.
5. **Send paths.** Hosted agent email: append at queue time in
   `queueOutboundEmail` (store text+html on the row so
   `api/src/routes/agent-email-draft.ts` previews match). Connected SMTP:
   append where each caller fixes the body *before*
   `dispatchMailboxSendAction` computes `mailboxSendFingerprint` — human
   `/mail` send route (per-send `includeSignature` override, default the
   mailbox setting), agent `mailbox_send` tool, Clients replies in
   `sendCommsMailboxReply` callers (before `claimCommsReply` stores the body).
   Gmail: at draft-compose time (`gmail-drafts.ts`), never at dispatch.
6. **Tests.** Renderer unit tests (substitution, line dropping, agent
   identity, empty template → null), MIME alternative round-trip, send-gate
   draft parity for hosted mail, and route authorization (member vs admin,
   cross-org 404). Postgres-backed suites run through Turbo with
   `DATABASE_URL` exported.

The backend branch must not edit files under `admin/`; the UI branch does not
edit server files. Either side needing a contract change edits
`packages/schemas/src/email-signature.ts` and says so at integration.
