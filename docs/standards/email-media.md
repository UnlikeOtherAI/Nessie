# Pictures, videos and documents in email

The Markdown body carries media through draft, review and delivery. The composer checks it live, admission prepares it, and the sender resolves it when fixing the outgoing body. [The email composer](email-composer.md) lists the entry points.

## Body grammar

| Item | Markdown |
| --- | --- |
| Picture | `![description](/api/attachments/<attachmentId>)` |
| Picture with a play button | `![description](/api/attachments/<attachmentId>#play)` |
| Linked picture | `[![description](/api/attachments/<attachmentId>)](<target>)` |
| Document | `[title](/documents/<spaceId>/<pageId>)` |

Use `parseEmailPictureSource` and `formatEmailPictureSource`, and `parseEmailDocumentAddress` and `formatEmailDocumentAddress`, from `packages/schemas/src/email-media.ts`. These helpers own the relative path grammar and UUIDs. `inspectEmailBodyMedia` consumes Markdown tokens so ordinary prose and code examples keep their meaning. An absolute document URL is an external URL. A picture can link to a document or an `http`, `https`, `mailto` or `tel` destination of at most 2,000 characters. A video is a linked picture with `#play`.

## Prepare, resolve and render

1. **Prepare outside the send transaction.** `prepareEmailBodyMedia` validates the complete body before publishing pictures or creating links. The body can name up to ten pictures and ten documents, counting repeated appearances and document targets on pictures. People reuse pictures only through the live selected-team attachment ACL. Agents use their scoped attachment authority. Both checks apply even when another sender already published a rendition. A document must be readable and shareable from the selected team. A permitted browser action can create a missing link through [the document link adapter](document-public-links.md#email-adapter).
2. **Publish a rendition.** `publishEmailPicture` reuses an `EmailBodyImage` by organisation, source and variant. The source must be PNG, JPEG, GIF or WebP, up to 10 MiB, with a 5 MiB limit for all GIFs. `renderEmailPicture` checks the decoded format and caps input at 40 million pixels. Sharp fits the output inside 1,200 × 6,000 pixels without enlarging it, applies orientation and strips metadata on re-encode. A plain GIF that fits keeps its bytes and animation. Oversized GIFs that decode and play renditions use a still. The play button is composited into the picture. For a video in Documents, the browser captures the still or lets the writer choose a picture.
3. **Store and serve the rendition.** `FileService` stores an accounted, email-owned attachment. With `storage.publicAssetUrl`, publication writes `public/email-media/<organizationId>/<imageId>.<ext>` and checks the copy with an anonymous read. A failed check cleans up and refuses publication unless another writer already published that rendition. Without an asset origin, or for an existing row without a public key, `GET /api/email-media/images/:imageId` is the public mirror. It checks the rendition's type and length, records public transfer usage and serves `nosniff` with a one-day cache. The separate rendition survives source deletion for email already sent. A later send still needs a readable source.
4. **Resolve read-only at signing.** `resolveEmailBodyMedia` checks the sender's authority, the stored rendition's organisation, type and size, and the document's current public link and space. A missing rendition or link refuses the send. A resolved result is bound to the body, organisation and authority that admitted it. The stale Outbox claim sweep can check existence for settlement without obtaining renderable media.
5. **Render both parts.** `renderEmailBody` shares `renderEmailPictureCell` with newsletters. The HTML picture has width and height attributes, displays at up to 600 px, and uses the description as alt text. A document alone in a paragraph becomes a bordered table with title, kind, size when known and an **Open** link. In a sentence it becomes a link. The text part uses `[description]` for an unlinked picture and `label: <address>` for linked pictures and documents. Remote Markdown images become links, so the HTML does not load third-party pixels from the body.

The inline budget is 512 KiB per picture and 1 MiB total, with up to 20 entries in `EmailInlineImagesSchema`. [Signature pictures](email-signatures.md#pictures-inline-when-small-a-public-object-when-big-the-api-mirror-otherwise) spend it first, then body pictures in order. Larger pictures and those beyond the remaining budget use their public URL. `sig-<attachmentId>@nessie` and `img-<renditionAttachmentId>@nessie` share the same frozen inline list, hosted `sendContext` and connected mailbox fingerprint. `loadSignatureInlineImages` verifies the organisation and publication record for either kind before reading bytes for MIME. Clients also stores `emailBodyMediaKey`, a hash of the media Markdown, so a retry can match a body whose stored text uses public URLs.

## Live check and link preview

`POST /api/v1/comms/email-media/check` takes `{ body }` up to 100,000 characters. It requires a person, a permitted mail request and selected-team authority, with a limit of 120 checks per minute per organisation and person. It returns document titles with `shared`, `willShare`, `cannotShare` or `unavailable`, plus structured `refusals`. It uses admission validation without publishing pictures or creating links. Composers check their current body, including an Outbox draft. The Outbox record carries no sharing state.

`POST /api/v1/comms/email-media/link-preview` takes an HTTP or HTTPS URL. It requires a signed-in person and a permitted mail request, with a limit of 20 previews per minute per organisation and person. The route uses [safeFetch](egress.md) for the metadata and image, with a shared ten-second timeout and 5 MiB limit per response. YouTube (`youtube.com`, `m.youtube.com`, `youtu.be`), Vimeo (`vimeo.com`, `player.vimeo.com`) and Loom (`loom.com`) use fixed oEmbed endpoints, allowing the `www.` prefix. Other pages supply `og:image` and optionally `og:title`. The route checks that the picture decodes and stores it as the caller's upload. An unusable preview returns `422 EMAIL_PICTURE_UNAVAILABLE`; the composer offers a local picture.

## Refusals

Each refusal identifies the picture or document and includes a title when available. The check returns the refusal list. Media admission returns `409 EMAIL_MEDIA_REFUSED` with `details.refusals`. Outbox settlement maps a refusal to its `media` failure.

| Code | Reason |
| --- | --- |
| `EMAIL_PICTURE_UNAVAILABLE` | The source is unreadable, the rendition is missing, or publication failed. |
| `EMAIL_PICTURE_UNSUPPORTED` | The source format, image contents or destination is unsupported. |
| `EMAIL_PICTURE_TOO_LARGE` | The source or rendition exceeds its byte limit. |
| `EMAIL_MEDIA_LIMIT` | The email exceeds the picture or document count. |
| `EMAIL_DOCUMENT_UNAVAILABLE` | The sender cannot read the document, the address no longer matches it, or the link is unavailable at resolve time. |
| `EMAIL_DOCUMENT_NOT_SHAREABLE` | The document, policy or sender cannot support sharing by link. |
| `EMAIL_DOCUMENT_NOT_SHARED` | The path requires an existing public link. A person can share it in Documents or send it from the Outbox. |

## Send paths

| Path | Where it prepares | Can create a link |
| --- | --- | --- |
| Browser Outbox **Send now** and **Schedule…** | API, before claiming or fixing the schedule | Yes |
| Outbox scheduled job and stale-claim sweep | Job resolves under captured authority. Sweep only checks for settlement. | No |
| Clients **New email** and **Draft with AI** send | API Clients email start or reply service | Yes, on the person's send |
| Connected mailbox **Mail** compose | API connected-mail send or compose-card send | Yes, on the person's send |
| Clients conversation quick reply | API reply service, with existing-link authority. The text box has no Insert group. | No |
| MCP `nessie_clients_outbox_email_send` | API Outbox service before the claim, with existing-link authority | No |
| `clients_message_prepare`, `clients_message_revise` | Agent admission, as specified below | No |
| `clients_reply`, `mailbox_send`, `email_send`, `email_trigger_reply` | Agent send admission before signing or freezing, as specified below | No |
| Gmail drafts, Outreach and newsletters | Gmail uses plain text. Outreach and newsletters use their own send paths and controls. | No |

An Outbox send that loses its picture or document link settles as `media` and returns to **To review**. See [Outbox sending and scheduling](clients-outbox.md#sending).

During a rolling deploy, the `outbox_email_media_claim` database check blocks old code from moving a media email to `sending`. A media claim must write `emailMediaClaimKey` equal to `sendKey`. The fence covers the parsed `emailMediaRequired` marker and conservatively matches literal image syntax and document links or link references in older drafts. The `NOT VALID` constraint leaves pre-existing rows intact and checks new writes. See [horizontal scaling](horizontal-scaling/overview.md).

## Agent contract

Paired programs use `nessie_clients_file_upload` with `clients_write` to get
an attachment ID for email start or an email or Facebook reply. It uses the
composer upload's credential scan, metadata handling, accounting and
thumbnail path. Email-ready PNG, JPEG, GIF and WebP also return Markdown.
`nessie_clients_email_link_preview` uses the same scope and returns Markdown
for a linked video still. `nessie_doc_get` and `nessie_doc_source_read`
return the current attachment ID for a readable Documents file. A picture ID
can go in the body. Files passed as attachments must also pass the sender's
ordinary upload ownership and availability checks.

`nessie_clients_email_media_check` uses `clients_read` and reports what the
person's Outbox Send would do, including documents it would share. The check
creates no links. MCP email start, reply and Outbox delivery require active
links. An unshared document is reported as `EMAIL_DOCUMENT_NOT_SHARED` in the
media refusal details.

The rich email tool descriptions say the body is Markdown and give the forms above. Gmail tools say plain text. Pictures use an attachment ID the agent already holds. A file-page read should supply that ID. A referenced picture or document is a source of the run and goes through run source admission, `assertOutboxSourcesShareable` where applicable, and the send path's live access check. Preparing or revising may publish pictures and check whether documents are readable and of a shareable kind. Direct sends require active links. No agent tool creates one. An agent can prepare a draft for a person to review and send from the Outbox.

## Verification

See [rich email focused gates](../testing/focused-gates/rich-email.md) for delivery, picture access, the claim fence and the composer suites. The integration check sends a picture and document from a reviewed draft to a test mailbox, inspects MIME and opens the document signed out.
