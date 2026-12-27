# Company email signatures

Org default applies to inheriting addresses; org/team admins manage org/selected-team named signatures, people pick per team, addresses toggle inclusion. Wire schema: `packages/schemas/src/email-signature.ts`.

## Where things live

| Data | Store | Writer |
| --- | --- | --- |
| Template/design/default | `EmailSignatureTemplate` (1/org: Markdown,`{KEY}`,`design`,`applyToAll`) | Owner/admin `PUT /api/v1/comms/email-signature/template` |
| Named signatures | `NamedEmailSignature` (org/team) | Managers `POST …/templates`, `PUT`/`DELETE …/templates/:signatureId` |
| Choice | `EmailSignatureChoice` (team+person) | Self `PUT …/choice` |
| Merge fields | `EmailSignatureField` (`POSITION`,`PHONE` seeded 1st read) | Owner/admin `POST`/`PATCH`/`DELETE …/fields` |
| Field values | `EmailSignatureValue` (org,person,field; field delete cascades) | Self/owner/admin `PUT …/values/:userId` |
| Published pics | `EmailSignatureImage` (unguessable id→attachment,`publicKey`) | Template save |
| Address switch/agent id | `MailboxSignatureSetting` (`mailbox`\|`comms`\|`agent`+id; nullable `enabled` inherits `applyToAll`; `agentIdentity`) | Manager `PUT /api/v1/identity/accounts/:accountId/signature` or `PATCH /api/v1/comms/agents/:agentId/mailbox` (`signature`) |

Reads: `GET /api/v1/comms/email-signature` (members), `GET /api/v1/identity/accounts/:accountId/signature` (openers; `withMailConnectionSettingsAccess` governs both). Audit: `email.signature.*`, `mail.signature.settings.updated`. Position/phone=extension data only; `FULL_NAME`/`EMAIL` never stored (`EMAIL`=sending address). Local org: `FULL_NAME` from local profile. UOA-bound: `FULL_NAME`=live name from the acting person's own session and selected team (`signaturePersonName`, `packages/team-admin/src/signature-person-name.ts`). Every signing function and every send's deps (`ConnectedMailSendDeps`) require that lookup, so a send path that leaves it out does not compile. A directory that cannot answer, or a run with no person's session, leaves the name empty, logs a warning and still sends (never the stale mirror); empty-only lines omitted. Person selector uses live team roster w/ translated unnamed-member label; previews match.

## Design and coverage

- **Admin › Email addresses › Email signatures**: designs (**Simple**, **Logo on the left**, **With a banner**, **Compact**) via **Start from a design**/**Change design** seed empty templates only; logo top/left, accent colour, divider, linked logo/banner, small print (**Add link**, **Describe the picture**).
- `applyToAll` (**Use on every email address**): migration sets `false` on non-blank Markdown; blank/new default `true`. Overrides: **Use the company signature** (bool) / **Follow company setting** (`null`). Coverage counts visible selected-team accounts+hosted mailboxes effective-on w/ non-empty template (fail: **Address count unavailable**). Body-only saves keep omitted `design`/pics/`applyToAll`.
- Doorways: address settings; composer w/o template (**Add a company signature**, owner/admin); address off (**Turn on signature** beside **The signature is off for this address.**); one-email override.
- Choice in **Your settings › Profile** or under composer; `GET /api/v1/comms/email-signature/catalog` (org+team signatures+choice). Delete clears choices. Human sends resolve choice for sending team→default; mailbox switch still gates; referenced attachments kept.
- **Signature fields** checks the generated code against existing and automatic fields. On the web, Enter and **Add field** use the same check. Field controls wait for a write and the refreshed overview. If a rename fails, the new label remains in the input for another attempt. A rename preserves the code and everyone’s answers.

## Paired MCP tools

Caller permissions apply.

| Tool | Scope | Contract |
| --- | --- | --- |
| `nessie_clients_signature_get` | `clients_read` | Design, Markdown, default, field IDs, published pics |
| `nessie_clients_signature_template_set` | `clients_write` | Markdown `{FIELD_KEY}`, design, `applyToAll` |
| `nessie_clients_signature_field_create`/`_update`/`_delete` | `clients_write` | Add/rename/reorder/delete (cascades values) |
| `nessie_clients_signature_values_get`/`_set` | `clients_read`/`clients_write` | Read/replace plain-text values (pass all kept) |
| `nessie_clients_signature_picture_upload` | `clients_write` | PNG/JPEG/GIF/WebP ≤5 MiB→`attachmentId` |
| `nessie_clients_signature_address_get`/`_set` | `clients_read`/`clients_write` | Get switch/source/HTML / set `true`\|`false`\|`null` |

Template/field/pic writes (and other-member values): org owner/admin. Address `kind`+ID: `mailbox` (IMAP/SMTP), `comms` (Google/MS), `channel` (Clients email→linked mailbox), `agent` (hosted, agent ID). Previews: caller values (connected) or sender identity (hosted), URL pics.

## Rendering

`packages/schemas/src/email-signature-render.ts` (inline-styled table, designed pics ≤600 px w/ dims). Preview: `SignaturePreview`+`EmailHtmlFrame`. Send: `packages/team-admin/src/email-signature.ts` (`sanitizeEmailHtml`, keeps Nessie pics). Tokens: `signatureTokenPattern()` (accepts `\{FULL\_NAME\}`), plain-text escaped; lines w/ ≥1 token all empty dropped whole (fieldless kept). Identity: person=own; agent=`agentIdentity` (`person`→`contactUserId`, fallback agent if left; `agent`→`FULL_NAME`=name, `POSITION`=`agentSubtitle`\|`DEFAULT_AGENT_SIGNATURE_SUBTITLE`, else empty). `EMAIL`=sending address. `appendEmailSignature`: `-- ` delimiter, HTML appended. MIME: `multipart/alternative`⊂`multipart/related`⊂`multipart/mixed`.

## The body

[Email composer](email-composer.md) Markdown→`renderEmailBody` (`packages/team-admin/src/email-body.ts`, via `appendEmailSignature`/`signOutgoingMail`):
- `isPlainEmailBody` (paragraphs+breaks, no escapes/entities): no HTML part w/o sig; escaped-text HTML w/ sig.
- Formatted: `markdown-it` (no raw HTML/indented code/setext/tables)→`sanitizeEmailHtml`. [Email media](email-media.md) resolves pics/doc links even w/o sig.
- Text part keeps paragraphs/lists/`>`/`label (url)`, drops emphasis/escapes; `isStoredBodyOf` checks Clients retry (+ media key).
- Gmail: `signGmailDraftMessage` uses `format:'plain'`.

## Pictures: inline when small, a public object when big, the API mirror otherwise

Save publishes readable org pics at session-less `GET /api/email-signature/images/:imageId` (`FileService`), unpublishes removed same tx; unpublished omitted. Tiers (`packages/team-admin/src/email-signature.ts`; `resolveEmailSignature` accepts `publicAssetUrl`):
1. **Inline:** ≤`SIGNATURE_INLINE_IMAGE_MAX_BYTES` (512 KiB), total ≤`SIGNATURE_INLINE_TOTAL_MAX_BYTES` (1 MiB); order: details→logo→banner→[body pics](email-media.md#prepare-resolve-and-render); `cid:sig-<attachmentId>@nessie`, `inlineImages` (`cid`,`attachmentId`,`mime`,`sizeBytes`; `EmailInlineImageSchema`), `buildOutboundMime` `multipart/related`. Never `data:`.
2. **Public object:** `NESSIE_STORAGE_PUBLIC_ASSET_URL` (`storage.publicAssetUrl`)+`publicKey`→`<publicAssetUrl>/public/email-signature/<organizationId>/<attachmentId>.<ext>` (`png`\|`jpg`\|`gif`\|`webp`; `signaturePublicObjectKey`), anon GET on `public/` only ([config](../deployment/configuration.md#public-signature-pictures)).
3. **API mirror:** `NESSIE_API_PUBLIC_URL` fallback (preview + pre-public-copy pics).

### Public copy lifecycle

`PUT /api/v1/comms/email-signature/template` (`packages/team-admin/src/email-signature-admin.ts`, when `storage.publicAssetUrl` set):
- Pre-save: `FileService.publishPublicObject` copies all template pics (even ≤512 KiB; overwrites). Quota→`507 SIGNATURE_IMAGE_PUBLISH_FAILED` (`details.unavailable`).
- Read-back: `unreadableSignaturePublicImages` (`safeFetch` anon GET) requires `200`, image MIME, exact size. Other write error/unreadable→log, delete new copies, fall back all to API mirror (save succeeds).
- Save tx sets `publicKey` (or `null` on fallback; unset env preserves kept keys). Post-commit `FileService.unpublishPublicObject` deletes orphans (error logged).
- `store.public`/`delete.public` org-scope events (idempotent/key, quota-gated). Rejects keys outside `public/` or w/o exact `<organizationId>` segment. `DELETE /api/attachments/:id`→`404` while referenced. Org delete cascades rows only (`public/email-signature/<organizationId>/` needs operator cleanup).

## Snapshot once, where the body is fixed

Append once; freeze `inlineImages` (cid→attachmentId); `loadSignatureInlineImages` loads at MIME build (refuses wrong org/type/size/missing cid).
- Hosted: `resolveHostedEmailSend`/`parkExternalEmailDraft` freeze text/HTML+hash; `inlineImages` in `EmailMessage.sendContext.signatureInlineImages` (checked on replay + `assertExternalReplyDelivery`).
- Connected SMTP: sign pre-`dispatchMailboxSendAction` fingerprint (`/mail` `includeSignature`, `mailbox_send`, trigger reply w/ agent identity); `ConnectedMailDeps.files` loads pre-claim (error stays `ready`).
- Clients: `sendCommsMailboxReply` pre-`claimCommsReply`; replay uses `isStoredBodyOf`.
- Gmail: `composeDraftForUser` only; plain, no pics; refuses HTML part.
- `mailbox_send`: signed once at the approval gate (`signMailboxSend`, `worker/src/run/pa-tools/mailbox-send-signed-body.ts`) and frozen in the approval's resume state. The approval preview shows that copy and the approved send transmits it without signing again; picture access and document links are still rechecked first.

## Verification

[Rich email gates](../testing/focused-gates/rich-email.md); `pnpm exec turbo run test:email-signatures --filter=@nessie/api` (migrated `DATABASE_URL`).
