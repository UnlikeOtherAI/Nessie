# Company email signatures

The company default is used for people and agents who follow the company's
signature settings. Organisation admins can also publish named signatures for
everyone. Team admins can manage named signatures for their own team, and
organisation admins can manage those signatures from the same team. Each
person can select their own template for the current team. An address can
still control whether a signature is included. The wire contract is
`packages/schemas/src/email-signature.ts`; the plan that introduced it is
[docs/plans/2026-10-21-email-signatures.md](../plans/2026-10-21-email-signatures.md).

## Where things live

| What | Store | Written by |
| --- | --- | --- |
| Template, design and company default | `EmailSignatureTemplate`, one row per organisation, with Markdown, `{KEY}` merge fields, `design` and `applyToAll` | Owner/admin, `PUT /api/v1/comms/email-signature/template` |
| Named signatures | `NamedEmailSignature`, scoped to the organisation or selected team | Organisation and team managers, `POST /api/v1/comms/email-signature/templates` and `PUT` / `DELETE /api/v1/comms/email-signature/templates/:signatureId` |
| Personal template choice | `EmailSignatureChoice`, keyed by team and person | The signed-in person, `PUT /api/v1/comms/email-signature/choice` |
| Merge fields (key + label) | `EmailSignatureField`; `POSITION` and `PHONE` seeded with the template row on the first read | Owner/admin, `POST`/`PATCH`/`DELETE /api/v1/comms/email-signature/fields` |
| A person's values | `EmailSignatureValue` (organisation, person, field); deleting a field deletes its values | The person, or an owner/admin, `PUT /api/v1/comms/email-signature/values/:userId` |
| Published pictures | `EmailSignatureImage`: an unguessable id → the attachment | Saving the template |
| Per-mailbox switch and agent identity | `MailboxSignatureSetting`, keyed by kind (`mailbox`, `comms`, `agent`) and id. Nullable `enabled` inherits `applyToAll`. An explicit `true` or `false` overrides it. | Mailbox manager via `PUT /api/v1/identity/accounts/:accountId/signature` for connected accounts, or `PATCH /api/v1/comms/agents/:agentId/mailbox` (`signature`) for hosted mailboxes |

`GET /api/v1/comms/email-signature` is readable by every member; `GET
/api/v1/identity/accounts/:accountId/signature` by whoever may open that account (the
composer defaults its switch from it), with the mail-sync settings' access rule
(`withMailConnectionSettingsAccess`) deciding both. Every write is audited
(`email.signature.*`, `mail.signature.settings.updated`).

Values such as a position or a phone number are signature-only extension data.
`FULL_NAME` and `EMAIL` are never stored in signature values. `EMAIL` is the
sending address. In a local organisation, `FULL_NAME` uses its local user
profile. In a UOA-bound organisation, the current renderer leaves `FULL_NAME`
empty: live UOA roster resolution is still needed for that field. It never
reads a stale local profile mirror. A line containing only the empty field is
omitted.
The person selector reads the current team roster in UOA mode and shows a
translated unnamed-member label when the provider has no display name or
address. The previews of actual sender details apply the same empty-name rule as the sender.

## Design and coverage

**Admin › Email addresses › Email signatures** owns the template. **Start from a design** or **Change design** offers **Simple**, **Logo on the left**, **With a banner** and **Compact**. The gallery sets the design and can seed an empty template with sample merge fields. It preserves existing wording. A design arranges the logo above or to the left of the details, with an optional accent colour, divider, linked logo or banner, and small print. Select a picture in the details to use **Add link** or **Describe the picture**.

**Use on every email address** sets `applyToAll` for inherited addresses. The migration sets it to `false` for templates that already have non-blank Markdown. Existing blank templates and new rows default to `true`. **Use the company signature** on an address saves an explicit choice. **Follow company setting** clears that override. Coverage counts addresses visible through the reader's selected-team account and hosted-mailbox authority, using the effective setting and whether the template has content. A failed count shows **Address count unavailable**. A body-only save from an older client preserves the current design, its published pictures and `applyToAll` when those fields are omitted.

The address settings are a second doorway into the template. In a composer with no configured template, an owner or admin sees **Add a company signature**. For an address whose effective setting is off, a manager can use **Turn on signature** beside **The signature is off for this address.** Mail compose also supports a one-email override.

The same tab lists signatures by scope and labels the example preview. A
person can choose in **Your settings › Profile** or under the composer.
`GET /api/v1/comms/email-signature/catalog` returns organisation signatures and the
selected team's signatures, plus that person's choice. Deleting a signature
clears the choices that refer to it. Human sends resolve the choice against
the sending team and fall back to the company default. The mailbox switch
still decides inclusion. The picture publisher keeps an attachment available
while any saved template references it.

## Paired MCP tools

Use **Admin › Email addresses › Email signatures** to see the design and the
company default. The signature section of each address shows its own switch.
A paired program uses the same permissions as the person who connected it.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_signature_get` | `clients_read` | Read the design, Markdown, company default, field IDs and published pictures. |
| `nessie_clients_signature_template_set` | `clients_write` | Save Markdown with `{FIELD_KEY}` placeholders and set the design or **Use on every email address**. |
| `nessie_clients_signature_field_create`, `nessie_clients_signature_field_update`, `nessie_clients_signature_field_delete` | `clients_write` | Add, rename, reorder or remove a custom field. Deleting the field removes its values. |
| `nessie_clients_signature_values_get`, `nessie_clients_signature_values_set` | `clients_read`, `clients_write` | Read or replace plain-text field values. The caller is the default person. Include all the values to keep when saving. |
| `nessie_clients_signature_picture_upload` | `clients_write` | Upload a PNG, JPEG, GIF or WebP up to 5 MiB. Put the returned `attachmentId` in the logo or banner when saving the design. |
| `nessie_clients_signature_address_get` | `clients_read` | Read the effective switch, its source and the rendered HTML. Disabled or empty signatures have no HTML. |
| `nessie_clients_signature_address_set` | `clients_write` | Set the switch to on (`true`), off (`false`) or follow the company (`null`). |

The template, field and picture tools that change company settings require
an organisation owner or admin. An owner or admin can also name another
organisation member in the values tools.

For an address, give its `kind` and ID. Use `mailbox` for an IMAP/SMTP mailbox,
`comms` for a Google or Microsoft connection, `channel` for a Clients email
channel, or `agent` with the agent's ID for a hosted mailbox. A Clients email
channel uses the settings of its linked mailbox, as the Outbox composer does.
The preview uses the caller's field values for connected mail and the configured
sender identity for hosted mail. Published pictures use URLs in the preview.

## Rendering

The pure layout and merge-field renderer is `packages/schemas/src/email-signature-render.ts`. It renders a table with inline styles and caps designed pictures at 600 px, with dimensions when available. `SignaturePreview` uses the same renderer in the browser, with `EmailHtmlFrame`, sender preview values and preview image URLs. `packages/team-admin/src/email-signature.ts` supplies the send-time identity, image URLs and inline parts, then sanitizes the resulting HTML.

- Markdown in, sanitized HTML (`sanitizeEmailHtml`, keeping Nessie's own
  pictures) plus a plain-text part out. Merge fields are matched with
  `signatureTokenPattern()`, which also accepts the editor's escaped spelling
  (`\{FULL\_NAME\}`). Values are plain text and are escaped so they can never
  become Markdown.
- A line holding at least one merge field, every one of which resolved empty,
  is dropped whole, label text included. A line without fields is kept.
- Sender identity: a person's send uses their own values. An agent's send uses
  the mailbox's `agentIdentity` — `person` signs with `contactUserId`'s values
  (falling back to the agent if that person left the organisation); `agent`
  maps `FULL_NAME` to the agent's display name, `POSITION` to `agentSubtitle`
  or `DEFAULT_AGENT_SIGNATURE_SUBTITLE`, and every other field to empty.
  `EMAIL` is always the sending address.
- `appendEmailSignature` adds a `-- ` delimiter line in the text part and appends
  the rendered signature to the HTML body. The alternatives travel in
  `multipart/alternative`, wrapped in `multipart/related` for inline pictures
  and `multipart/mixed` for attachments.

## The body

Every email is written in [the email composer](email-composer.md), whose body
is Markdown. `renderEmailBody` (`packages/team-admin/src/email-body.ts`) turns
it into both parts, and `appendEmailSignature` / `signOutgoingMail` call it for
every send above:

- **Plain stays plain.** A body that is only paragraphs of text and line
  breaks, with no escape or entity (`isPlainEmailBody`), leaves exactly as
  written — no HTML part without a signature, and the escaped-text HTML beside
  one — so an agent's plain email is byte-for-byte what it was.
- **Formatting becomes HTML.** `markdown-it` renders the body with raw HTML,
  indented code, setext headings and tables disabled. `sanitizeEmailHtml`
  sanitizes the result. [Email media](email-media.md) resolves body pictures and
  document links even when the send has no signature.
- **The text part reads without markup.** Paragraphs, list markers, `>`
  quotes and `label (url)` links are kept; emphasis marks and escapes are
  dropped. A Clients message stores this text part. `isStoredBodyOf` compares
  it on retry, with a body key for drafts carrying media.
- **Gmail drafts are plain.** `signGmailDraftMessage` passes
  `format: 'plain'`: what was typed in Gmail's plain text field is what goes.

## Pictures: inline when small, a public object when big, the API mirror otherwise

A template can show Markdown pictures, a logo and a banner. Saving publishes
the organisation's pictures the saving admin can open under
`GET /api/email-signature/images/:imageId`, served without a session through
the `FileService`; a picture the saved template no longer shows is unpublished
in the same transaction. The renderer leaves out a picture that was never
published, and sends each published one in one of three tiers:

1. **Inline** — a picture of at most `SIGNATURE_INLINE_IMAGE_MAX_BYTES`
  (512 KiB), while the email's inline pictures stay within
  `SIGNATURE_INLINE_TOTAL_MAX_BYTES` (1 MiB). The signature spends the budget
  first, in details, logo and banner order, then [body pictures](email-media.md#prepare-resolve-and-render)
  use the remainder. The HTML
   shows it as `<img src="cid:sig-<attachmentId>@nessie">` and the renderer
   lists it in `inlineImages` (`cid`, `attachmentId`, `mime`, `sizeBytes`;
   `EmailInlineImageSchema`). The bytes travel as an inline part of a
   `multipart/related` that wraps the `multipart/alternative` (inside
   `multipart/mixed` when there are files), built by `buildOutboundMime`. Never
   a `data:` URI: Gmail strips those. This tier is unchanged by the next two.
2. **Public object** — any other picture, when the deployment sets
   `NESSIE_STORAGE_PUBLIC_ASSET_URL` (`storage.publicAssetUrl`) and the picture
   has a public copy (`EmailSignatureImage.publicKey`), links
   `<publicAssetUrl>/public/email-signature/<organizationId>/<attachmentId>.<ext>`
   (`png`, `jpg`, `gif`, `webp`; `signaturePublicObjectKey`), read straight
   from the object store and never through the API. The store opens the
   bucket's `public/` prefix to anonymous GET and nothing else; the edge setup
   is in [configuration](../deployment/configuration.md#public-signature-pictures).
3. **API mirror** — otherwise the picture links its public address on
   `NESSIE_API_PUBLIC_URL`, as before. The mirror route stays in place either
   way: it is the admin preview's path, and the fallback for a picture saved
   before public copies were turned on.

The inline constants and key builder live in
`packages/team-admin/src/email-signature.ts`; the renderer reads
`NESSIE_STORAGE_PUBLIC_ASSET_URL` from the environment like
`NESSIE_API_PUBLIC_URL`, and `resolveEmailSignature` takes `publicAssetUrl` to
override it.

### Public copy lifecycle

`PUT /api/v1/comms/email-signature/template`, when `storage.publicAssetUrl` is set
(`packages/team-admin/src/email-signature-admin.ts`):

- **Before the save**, every picture the template shows is copied to its key
  with `FileService.publishPublicObject` — all of them, not only those over the
  inline limit, because a small picture still goes out as a link once an
  email's inline budget is spent. Re-publishing a key overwrites the same
  object. Only a storage-quota refusal refuses the save
  (`SIGNATURE_IMAGE_PUBLISH_FAILED`, 507, `details.unavailable` naming the
  pictures).
- **Then every copy is read back anonymously** at `publicAssetUrl/<key>`
  (`unreadableSignaturePublicImages`, through `safeFetch`, the way a
  recipient's mail app reads it) and is linked only if it answers `200` with an
  image type and its exact size. Writing under `public/` proves nothing about
  who may read it — that is the store's policy (MinIO's anonymous download,
  S3's Block Public Access and bucket policy, a CDN's origin access) — so it is
  measured, not assumed. When the store refuses a write for any other reason or
  any copy is unreadable, the error is logged, the copies this call made are
  removed, and **every picture falls back to the API mirror link**: the save
  succeeds and no email ever links a picture a stranger cannot open.
- **The save** records each picture's key on its `EmailSignatureImage` row in
  the same transaction that publishes the set — or clears it (null) when the
  picture fell back to the mirror. A kept picture saved while the variable is
  unset keeps the key it had.
- **After it commits**, every key that was held before and no published picture
  holds now is removed with `FileService.unpublishPublicObject`. A removal that
  fails is logged and the save stands: the object is only an unreferenced
  copy.

A public copy is a second object and is accounted like one: `store.public` and
`delete.public` usage events at organisation scope, settled per key so
publishing or unpublishing twice never counts a byte twice, and quota-gated.
`FileService` refuses any key that is not under `public/` or does not name the
organisation as a whole path segment.

A published picture's attachment cannot be discarded as a pending upload
(`DELETE /api/attachments/:id` answers 404 while an `EmailSignatureImage` row
names it), so neither the mirror nor a public copy loses its bytes underneath
the template. An organisation's deletion cascades its rows away without
removing its public copies; they stay readable until an operator removes
`public/email-signature/<organizationId>/`.

## Snapshot once, where the body is fixed

The signature is appended exactly once, at the point the send fixes its body,
so a preview, a fingerprint and a retry all carry the same bytes. Attachments
are immutable, so for an inline picture what is fixed is the mapping
cid → attachment (`inlineImages`), never its bytes: the HTML with its `cid:`
references is the fixed body, and `loadSignatureInlineImages` reads the bytes
through the `FileService` when the MIME is built. It refuses the send — never
leaves a broken `cid:` — when a picture is no longer this organisation's,
changed type or size, or is not in the HTML.

- **Hosted agent mail** — when the draft is frozen (`resolveHostedEmailSend`,
  `parkExternalEmailDraft`): the signed text and HTML are part of the frozen
  arguments the approver reads and the argument hash covers, and the queued
  `EmailMessage` stores both. The frozen arguments' `inlineImages` ride on the
  queued row's `sendContext` (`signatureInlineImages`), which the replay check
  and `assertExternalReplyDelivery` compare with the approval; dispatch reads
  the bytes. A template edit after the freeze changes nothing. The approval
  draft shows the HTML it already has; a `cid:` picture may render there as a
  placeholder.
- **Connected SMTP** — by each caller before `dispatchMailboxSendAction`
  fingerprints the body: a person's `/mail` send (`includeSignature` overrides
  the mailbox switch for that one email), the agent `mailbox_send` tool and the
  automatic email-trigger reply (the mailbox's agent identity). The fingerprint
  covers the HTML and the cid map; `dispatchMailboxSendAction` reads the
  pictures through `ConnectedMailDeps.files` before it claims the action, so a
  picture that cannot be read refuses the send while it is still `ready`.
- **Clients email replies** — in `sendCommsMailboxReply`, before
  `claimCommsReply` stores the body; a replay matches the stored signed body
  (`isStoredBodyOf`).
- **Gmail** — at draft creation (`composeDraftForUser`), never at dispatch.
  Gmail drafts carry the plain-text signature only, so no pictures: Nessie edits and sends
  Gmail drafts as plain text, and refuses to send a draft that has an HTML
  part.

The `mailbox_send` approval preview renders the mailbox's current signature
beside the frozen body, because that tool signs when it runs.

## Verification

See [rich email focused gates](../testing/focused-gates/rich-email.md) for
template saves, rendering, inline delivery and the signature browser journey.
Run `pnpm exec turbo run test:email-signatures --filter=@nessie/api` with a migrated
`DATABASE_URL` for the paired-credential HTTP test. It compares tool results
with the signature routes and checks the scope, company role and address
boundaries.
