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
`FULL_NAME` and `EMAIL` are never stored: they resolve from the sender.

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

## Pictures ride inside the email when small, stay a link when big

A template's pictures are `/api/attachments/<id>` uploads, which a recipient's
mail app cannot open. Saving the template publishes each picture it shows — an
image of this organisation that the saving admin can open — under
`GET /api/email-signature/images/:imageId`, served without a session through
the `FileService`; a picture the saved template no longer shows is unpublished
in the same transaction. The renderer leaves out a picture that was never
published, and sends each published one in one of two tiers:

- **Inline** — a picture of at most `SIGNATURE_INLINE_IMAGE_MAX_BYTES`
  (512 KB), while the email's inline pictures stay within
  `SIGNATURE_INLINE_TOTAL_MAX_BYTES` (1 MB), spent in template order. The HTML
  shows it as `<img src="cid:sig-<attachmentId>@nessie">` and the renderer
  lists it in `inlineImages` (`cid`, `attachmentId`, `mime`, `sizeBytes`;
  `SignatureInlineImageSchema`). The bytes travel as an inline part of a
  `multipart/related` that wraps the `multipart/alternative` (inside
  `multipart/mixed` when there are files), built by `buildOutboundMime`. Never
  a `data:` URI: Gmail strips those.
- **Link** — any larger picture, or one that would overflow the email's
  budget, is rewritten to its public address on `NESSIE_API_PUBLIC_URL`, as
  before. The public route stays the admin preview's path too.

The constants live beside the renderer in
`packages/team-admin/src/email-signature.ts`.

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
