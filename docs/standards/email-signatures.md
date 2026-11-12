# Company email signatures

One organisation-wide signature, written by an organisation owner or admin and
appended to outgoing email by every mailbox that turned it on — a person's
send and an agent's alike. The wire contract is
`packages/schemas/src/email-signature.ts`; the plan that introduced it is
[docs/plans/2026-10-21-email-signatures.md](../plans/2026-10-21-email-signatures.md).

## Where things live

| What | Store | Written by |
| --- | --- | --- |
| The template (Markdown, `{KEY}` merge fields) | `EmailSignatureTemplate`, one row per organisation | Owner/admin, `PUT /api/email-signature/template` |
| Merge fields (key + label) | `EmailSignatureField`; `POSITION` and `PHONE` seeded with the template row on the first read | Owner/admin, `POST`/`PATCH`/`DELETE /api/email-signature/fields` |
| A person's values | `EmailSignatureValue` (organisation, person, field); deleting a field deletes its values | The person, or an owner/admin, `PUT /api/email-signature/values/:userId` |
| Published pictures | `EmailSignatureImage`: an unguessable id → the attachment | Saving the template |
| Per-mailbox switch and agent identity | `MailboxSignatureSetting`, keyed by kind (`mailbox`, `comms`, `agent`) and id; no row means `DEFAULT_MAILBOX_SIGNATURE_SETTINGS` (off) | The mailbox's manager: `PUT /api/accounts/:accountId/signature` for connected mailboxes and Gmail accounts, `PATCH /api/agents/:agentId/mailbox` (`signature`) for hosted mailboxes |

`GET /api/email-signature` is readable by every member; `GET
/api/accounts/:accountId/signature` by whoever may open that account (the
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
address. The signature previews apply the same empty-name rule as the sender.

## Rendering (`packages/team-admin/src/email-signature.ts`)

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
- The message leaves as `appendEmailSignature`: a `-- ` delimiter line in the
  text part and the body as escaped HTML beside the signature, sent as
  `multipart/alternative` — wrapped in `multipart/related` when the signature
  shows inline pictures, and inside `multipart/mixed` with attachments.

## The body

Every email is written in [the email composer](email-composer.md), whose body
is Markdown. `renderEmailBody` (`packages/team-admin/src/email-body.ts`) turns
it into both parts, and `appendEmailSignature` / `signOutgoingMail` call it for
every send above:

- **Plain stays plain.** A body that is only paragraphs of text and line
  breaks, with no escape or entity (`isPlainEmailBody`), leaves exactly as
  written — no HTML part without a signature, and the escaped-text HTML beside
  one — so an agent's plain email is byte-for-byte what it was.
- **Formatting becomes HTML.** Any other body is rendered by `markdown-it`
  (raw HTML off, sanitized with `sanitizeEmailHtml`) into the HTML part, even
  without a signature. Indented code and underlined (setext) headings are off,
  because plain prose trips them; tables and images are off, because the editor
  offers neither and a recipient cannot open an attachment link.
- **The text part reads without markup.** Paragraphs, list markers, `>`
  quotes and `label (url)` links are kept; emphasis marks and escapes are
  dropped. A Clients message stores this text part, and `isStoredBodyOf`
  compares a retry against it.
- **Gmail drafts are plain.** `signGmailDraftMessage` passes
  `format: 'plain'`: what was typed in Gmail's plain text field is what goes.

## Pictures: inline when small, a public object when big, the API mirror otherwise

A template's pictures are `/api/attachments/<id>` uploads, which a recipient's
mail app cannot open. Saving the template publishes each picture it shows — an
image of this organisation that the saving admin can open — under
`GET /api/email-signature/images/:imageId`, served without a session through
the `FileService`; a picture the saved template no longer shows is unpublished
in the same transaction. The renderer leaves out a picture that was never
published, and sends each published one in one of three tiers:

1. **Inline** — a picture of at most `SIGNATURE_INLINE_IMAGE_MAX_BYTES`
   (512 KB), while the email's inline pictures stay within
   `SIGNATURE_INLINE_TOTAL_MAX_BYTES` (1 MB), spent in template order. The HTML
   shows it as `<img src="cid:sig-<attachmentId>@nessie">` and the renderer
   lists it in `inlineImages` (`cid`, `attachmentId`, `mime`, `sizeBytes`;
   `SignatureInlineImageSchema`). The bytes travel as an inline part of a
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

The constants and key builder live beside the renderer in
`packages/team-admin/src/email-signature.ts`; the renderer reads
`NESSIE_STORAGE_PUBLIC_ASSET_URL` from the environment like
`NESSIE_API_PUBLIC_URL`, and `resolveEmailSignature` takes `publicAssetUrl` to
override it.

### Public copy lifecycle

`PUT /api/email-signature/template`, when `storage.publicAssetUrl` is set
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
