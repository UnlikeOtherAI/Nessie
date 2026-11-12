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

Saving a template requires both read access and `isRelinkableAttachment` for
every image before any publication row or public object is created. Clients
message images, Computer command images and retained tool images cannot become
signature images merely because the editor may read them. Ordinary logo uploads
use the existing Save signature flow. Attachment reads retain the request's
original admitted actor; identity fields alone do not recreate UOA authority.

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
   `<publicAssetUrl>/public/email-signature/<organizationId>/<generation>/<attachmentId>.<ext>`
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

Save signature keeps its existing interaction: quota refusal returns 507;
other copy or anonymous-probe failures save using the API mirror. The ordinary
upload, Save and remove controls remain the home and doorways. No new control,
layout or keyboard action is introduced. Publication still follows the route's
read-access and relinkability checks, before any public write.

Runtime owns the lifecycle in `files/public-objects.ts`,
`public-object-references.ts` and `public-object-cleanup.ts`:

- Fingerprint the immutable source stream. Commit a `PublicObjectPublication`
  intent binding its source key, attachment, organisation, MIME, SHA-256, size,
  unique generation key and original accounting attribution **before PUT**.
  The same transaction reserves the full copy size with a `store.public`
  event under the organisation's storage admission lock. A quota refusal writes
  neither an intent nor anonymous bytes. A currently referenced generation with
  matching content can be reused without PUT or a second reservation.
- PUT once to that generation's key. Verify the streamed digest and byte count,
  then mark the exact intent ready. No recovery worker ever repeats PUT to the
  same key. Failed or interrupted work keeps its durable intent. Ten minutes
  without activation makes a preparing/ready generation eligible for retirement;
  a late request cannot activate it and the save keeps the API mirror instead.
- Probe the returned key anonymously as before. The template transaction uses
  `withSignaturePublicObjectReferences` under that **same admission lock**.
  It activates only ready, unexpired copies (or existing active keys), clears
  unusable keys to the API mirror, and retires replaced active keys atomically
  with the new reference set. A failed transaction leaves an expiring ready
  intent, not an untracked object.
- Immediate cleanup is an optimisation. `FileService.retryPublicObjectDeletions`
  runs through API maintenance every minute, selecting at most 100 due rows in
  oldest-due order. Each attempt moves its next check five minutes forward, so a
  storage failure does not starve later rows. Under the reference lock it checks
  current signature references, irreversibly retires unreferenced generations,
  then deletes outside the transaction. A successful DELETE settles that key's
  ledger to zero in a fresh transaction. A DB failure repeats DELETE and settlement
  safely. No unrecorded key receives cleanup authority.

The requested stable key is a logical name; callers must use the returned key.
An old save can never restore a retired generation. A delayed DELETE cannot
reach a new generation, and a delayed PUT cannot overwrite it. Tombstones have
no cascade to attachments or organisations and are retained indefinitely:
expiry of a database lease cannot cancel a storage operation already dispatched.
Even a successful DELETE is retried, because an abandoned PUT could finish later.
A deleted organisation's tombstones still erase its objects; no new accounting
rows can be attributed to a deleted organisation.

Accounting is conservative during preparation and after a failed DELETE or
settlement: reserved bytes remain charged. At quiescence, referenced anonymous
bytes and net public-copy events agree after recovery. There is no distributed
transaction with the provider: a late abandoned PUT can briefly restore orphan
bytes after a successful delete/settlement, until the next tombstone sweep. The
system does not claim instantaneous bucket/ledger equality during that window,
or immediate revocation of previously cached recipient copies.

### Legacy adoption and deployment

`20261112113000_public_object_lifecycle` is additive and listed in the deploy
incompatibility manifest because old writers use stable keys without the fence.
Drain and stop **all** old API/worker writers and cleanup holders before migration,
and confirm their dispatched legacy storage calls have settled. Process exit
alone cannot fence a provider-side request already in flight. If provider
quiescence cannot be established, hold deployment rather than claim legacy
keys are protected from those old calls. Never restart old writers against the
adopted state. The existing post-migrate reconcile
job calls runtime's `reconcilePublicObjectAccounting` before the compatible
binaries boot. It adds only missing ledger deltas for adopted live references;
it does not delete or rewrite historical usage/audit events. If reconciliation
fails, keep the rollout stopped and roll forward.

The migration adopts saved signature keys as active and preserves their URLs.
It also adopts keys found in historical public-copy ledger events as retired
orphans when no saved reference holds them, including keys whose ledger net is
zero. Maintenance protects current references and retries deletion of those
known orphans. Saved legacy keys remain valid with public assets disabled. On an enabled save,
runtime fingerprints their existing public bytes and reuses a matching active
key without another PUT or reservation. A missing or mismatched copy needs a
new generation. Removed legacy keys
cannot be resurrected by a stale save.

This is **not** bucket enumeration. Old writes which failed before recording
any event and have no saved reference cannot be discovered from SQL. Their
reconciliation requires provider-supported inventory, a scoped comparison with
adopted keys and separate reviewed admission of cleanup intents; this change
neither invents a provider listing API nor manually removes live objects. Do
not purge tombstones or claim that all historical orphan bytes were found.

Focused tests and remaining manual gates are in
[public object lifecycle verification](../testing/public-object-lifecycle.md).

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
