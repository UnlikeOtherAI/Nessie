# Rich email: pictures, video stills, document links and a designed signature

An email written in Nessie can show pictures, a video still that opens the
video, and a card that opens a document. The company signature becomes a
designed footer that every address signs with unless it is switched off. This
plan is the agreement between the tranches that build it; the contract types
land first in `packages/schemas` and are the authority once they exist.

## What exists and what is missing

Exists: one company signature per organisation (Markdown template, merge
fields, published pictures, a per-address switch that defaults to off), one
`EmailComposer` for every email surface, a Markdown body rendered by
`renderEmailBody`, and a public-picture pipeline for the signature
([email signatures](../standards/email-signatures.md),
[email composer](../standards/email-composer.md),
[Outbox](../standards/clients-outbox.md)).

Missing: a picture in the body (the renderer disables images and the composer
has no upload), a picture that links out, anything for video, any way for an
outside recipient to open a Nessie document, a signature layout beyond text in
a column, and a company-wide signature switch.

## What a person gets

1. **Insert in the email composer**: Picture, Video, Document. Each lands
   where the caret is.
   - **Picture**: from this computer or from Documents. Selecting it offers
     Link, Play button, Description and Remove.
   - **Video**: paste a link (YouTube, Vimeo, Loom or any page) and Nessie
     fetches the preview picture and draws a play button on it; or choose a
     video in Documents and Nessie takes a still from it and shares the video
     by link. Either way the email shows a still; pressing it opens the video.
     Mail apps do not play video, so this is how every sender does it.
   - **Document**: choose a document; the email shows a card with its title,
     kind and size that opens the document.
2. **A designed company signature** at Admin › Email addresses › Signature:
   start from a design, choose a layout, add a logo, an accent colour, a
   divider, a banner picture with a link (the bottom bar) and small print.
   One switch puts it on every address.
3. **Documents shared by link**: a document's Share dialog gains "Anyone with
   the link can view". The link opens a page that needs no account.

## Decisions

Each is settled here so the tranches do not reopen it.

1. **Media lives in the Markdown body.** No second payload beside the body.
   Every send path already carries one body string through
   `appendEmailSignature`; a separate block list would touch about fifteen
   sites and the Clients replay check (`isStoredBodyOf`) would not see it.
2. **A send never publishes.** Pictures are published and document links are
   created at admission, outside any transaction, by `prepareEmailBodyMedia`.
   Where the body is fixed, `resolveEmailBodyMedia` only reads what admission
   left and refuses the send when something is missing. A path that forgets to
   prepare fails loudly instead of sending a hole.
3. **Only a person's press shares a document.** A public link is created when
   a signed-in person presses Send or Schedule in the browser, or switches it
   on in Documents. An agent, a scheduled job and an MCP client never create
   one: they may link a document that is already shared, and are refused
   otherwise. An agent that wants to send an unshared document prepares the
   email for the Outbox, where the reviewer's Send shares it.
4. **The play button is drawn into the picture.** Mail apps do not position
   one element over another reliably, so the published picture carries the
   button. `sharp` composites it; nothing extracts video frames on the server
   (ffmpeg stays out, per [file storage](../standards/file-storage.md)). A
   still from a Documents video is captured in the browser.
5. **Pictures are sent as a rendition, not the upload.** At most 1,200 px
   wide, shown at most 600 px wide, metadata stripped. A phone photo no longer
   leaves as six megabytes.
6. **One inline rule for every picture in an email.** The signature's rule
   stands: a picture of at most 512 KB rides inside the email while the total
   stays within 1 MB; the rest link their public copy. Signature pictures are
   counted first, then the body's in order.
7. **One company signature, not several.** The existing invariant holds. The
   gallery offers starting designs for that one signature. (Open question 1.)
8. **A new signature is on for every address; existing ones keep their
   behaviour.** `applyToAll` defaults to true for a template written after
   this ships and is false for templates that exist today, so no company's
   emails change on deploy. One press turns it on.
9. **A remote picture address is not embedded.** `![x](https://…)` in a body
   leaves as a link with the description. Only Nessie's own published
   pictures are shown, so no body can carry a third party's tracking pixel.
10. **Gmail stays plain.** Gmail drafts carry plain text; the Insert group is
    not offered there.

Not in this build: picture size presets, tables, pictures or cards in
Outreach batches and templates, files attached to an Outbox email, a play
button on the signature banner, showing sent pictures in the Clients
conversation bubble (it shows the text part) or in the hosted Mail reader,
spreadsheets, folders and packages shared by link, link expiry, and an agent
tool that fetches a video's preview picture.

## The body grammar

The body is Markdown. Three forms are new; `packages/schemas/src/email-media.ts`
parses and formats them and nothing else may.

| What | Markdown |
| --- | --- |
| Picture | `![description](/api/attachments/<attachmentId>)` |
| Picture with a play button | `![description](/api/attachments/<attachmentId>#play)` |
| Picture that links out | `[![description](/api/attachments/<attachmentId>)](<target>)` |
| Document | `[title](/documents/<spaceId>/<pageId>)` |

- `<target>` is an `http`, `https`, `mailto` or `tel` address, or a document
  address. A video is a linked picture with `#play`.
- A document link alone in its paragraph is drawn as a card. Inside a
  sentence it is an ordinary link to the same public address.
- `/documents/<spaceId>/<pageId>` is the admin's existing document address
  (`DocumentWindowPage`). Only this relative form is a document; an absolute
  address is an external link.
- The fragment never reaches a server, so `/api/attachments/<id>#play` loads
  in the app as it does today.

## How an email with media leaves

Three steps, in `packages/team-admin/src/email-media.ts` unless named.

### 1. Prepare (admission, no transaction)

`prepareEmailBodyMedia(deps, { organizationId, teamId, body, actor })` returns
`{ ok: true }` or the list of refusals (`EmailMediaRefusal`: a code and the
picture or document it is about).

- **Pictures.** Each attachment must be the organisation's, readable by the
  actor through the check that guards an outgoing file today
  (`loadMailSendFiles`, `loadCommsReplyFiles`, `loadRunEmailAttachments`), a
  PNG, JPEG, GIF or WebP, and at most 10 MB (an animated GIF at most 5 MB).
  `publishEmailPicture` then makes the rendition once per source and variant:
  resized to at most 1,200 px wide, WebP converted to PNG or JPEG, a GIF left
  as it is, the play button composited for `#play`, stored through
  `FileService` as an attachment of its own, with a public copy at
  `public/email-media/<organizationId>/<imageId>.<ext>` when
  `storage.publicAssetUrl` is set, read back anonymously as the signature's
  copies are. The row is `EmailBodyImage`. It is kept for as long as the
  organisation exists: a sent email keeps showing what was sent.
- **Documents.** Each page must be in the actor's team, readable by the
  actor, and of a kind that can be shared (below). With an active public
  link, nothing more happens. Without one, a person actor who may share it
  gets one created; anyone else is refused `EMAIL_DOCUMENT_NOT_SHARED`.
- **Limits.** Ten pictures and ten documents an email.

### 2. Resolve (where the body is fixed, read only)

`resolveEmailBodyMedia(db, { organizationId, body })` reads the
`EmailBodyImage` rows and active public links the body names.
`signOutgoingMail` calls it and passes the result to `renderEmailBody`; a
picture with no row or a document with no active link refuses the send with
`EMAIL_PICTURE_UNAVAILABLE` or `EMAIL_DOCUMENT_UNAVAILABLE`.

### 3. Render

`renderEmailBody(body, format, media)` enables the Markdown image rule and
draws:

- **A picture**: `<img>` with `width` and `height` attributes (Outlook
  ignores `max-width`), `max-width:100%; height:auto`, the description as
  `alt`, wrapped in its link when it has one. The source is `cid:` or the
  public copy, by the inline rule. The Content-ID is
  `img-<renditionAttachmentId>@nessie`.
- **A document card**: a one-row table with a border and no background, so
  it reads in a dark mail app: the kind (`PDF`, `Video`, `Document`), the
  title as the link, the size, and "Open".
- **The text part**: a picture is `[description]`, a linked picture
  `description: <address>`, a document `title: <address>`.

The picture cell's markup is the newsletter's: move it out of
`renderNewsletterHtml` into one shared helper both renderers call, with the
newsletter's output unchanged (its renderer tests prove it).

`SignatureInlineImageSchema` becomes `EmailInlineImageSchema` with the
Content-ID `^(sig|img)-<uuid>@nessie$`; the frozen hosted arguments, the
`sendContext` list, `mailboxSendFingerprint` and the loader keep one array
for both kinds. `loadSignatureInlineImages` learns the `img-` kind: the
attachment must be a rendition this organisation's `EmailBodyImage` names.

### Where each path prepares

| Path | Prepare | Document links created |
| --- | --- | --- |
| Outbox Send now, Schedule (browser) | in the route, before the claim | yes, as the person |
| Outbox scheduled job, sweep | never; resolve only | no |
| Clients New email, Draft with AI send (browser) | in the route | yes |
| Mail compose send, connected mailbox (browser) | in the route | yes |
| Clients conversation quick reply | in the route | no: it is a text box |
| `clients_message_prepare`, `clients_message_revise` | in the handler: pictures published, documents checked readable and shareable in kind | no |
| `clients_reply`, `mailbox_send`, `email_send`, `email_trigger_reply` | in the handler, before signing | no |
| MCP `nessie_clients_outbox_email_send` | before the claim | no |
| Outreach, Gmail, newsletter | unchanged; media syntax is refused or plain | no |

The Outbox gains the failure `media` ("A picture or linked document is no
longer available") for a scheduled item whose link was switched off or whose
picture is gone; the item returns to To review.

**What Send would say, before it is pressed.** `POST /api/email-media/check`
takes the body as it stands and answers, for the signed-in person in the
selected team, each linked document's title and whether it is `shared`,
`willShare`, `cannotShare` or `unavailable`, and every refusal a Send would
give. It runs the validation half of prepare and changes nothing. Every
composer with Insert calls it, so the warning that sending shares a document
appears in New email and Mail compose as it does in the Outbox, the server
parses the body rather than the admin, and no sharing state rides on the
Outbox item.

**Rolling deploys.** A worker that predates this build would send the picture
syntax to a customer as text. The send-pipeline tranche reads
[horizontal scaling](../standards/horizontal-scaling/overview.md) and the
`emailAddressingClaimKey` precedent in the Outbox, and makes an old build
unable to claim an item whose body names media. It says in its report what it
chose.

## Documents shared by link

- **One link per document, on or off.** `DocumentPublicLink`: a page, an
  unguessable token, who switched it on and when, `revokedAt`. Switching it
  off revokes the token; switching it on again makes a new one.
- **Who.** While the setting allows it: for a document in the team's or a
  project's Documents, any member of the selected team who can open it and
  may edit it (the existing page-edit policy check); for a document in a
  person's own space, its owner (the rule that guards `KnowledgePageShare`).
  Whoever could switch it on can stop it, and so can an organisation owner or
  admin from the settings list.
- **The link follows the document, not the person.** A team document's link
  keeps opening after the person who shared it leaves; the settings list is
  where it is seen and stopped. A link stops opening the moment its document
  can no longer be shared: marked sensitive, made private to an agent,
  archived, deleted, or moved to another team, which revokes it.
- **Creating one needs the signed-in person's own request.** `ensureForPerson`
  takes the route's `AuthorizedActionContext` and refuses without it, so
  decision 3 is held by the type and not by a comment.
- **The setting** is `documents.publicLinks` on the `ScopedSetting` cascade
  (organisation, then team): `allowed` by default, lockable
  ([scoped settings](../standards/scoped-settings.md)). (Open question 2.)
- **What can be shared.** A `document` page and a `file` page whose
  sensitivity is normal and that is not private to an agent. Not a
  spreadsheet, folder or package yet; the switch is not offered there and
  says why.
- **What the link shows.** The current version a reader with view access
  sees, live. `GET /shared/:token` in the admin, outside the signed-in shell,
  on the organisation's own address where the deployment has tenant hosts
  ([team hosts](../standards/team-hosts.md)). It shows the organisation's
  name and logo, the title, and the document: Markdown rendered, a PDF, a
  picture, a video or audio player, or a download for any other file. Links
  to other documents inside it are text. `noindex`.
- **Public routes** follow the pattern of
  `GET /api/email-signature/images/:imageId`: `public: true`, the same 404
  for every failure, bytes through `FileService`, transfer usage recorded
  with the actor `public`. Media answers range requests. A picture inside a
  shared Markdown document is served only when the shared version shows it.
- **An owner sees and stops every link.** The page that holds the setting
  lists the team's shared documents with who shared each and a Stop sharing
  action.
- Every create and revoke is audited.

## The company signature

`EmailSignatureTemplate` gains `design` and `applyToAll`.

```ts
type SignatureDesign = {
  layout: 'stacked' | 'sideBySide'      // logo above, or left of, the details
  logo: { attachmentId: string; width: number; link: string | null } | null
  accentColor: string | null            // divider and links
  divider: boolean                      // a rule above the signature
  banner: { attachmentId: string; description: string; link: string | null } | null
  smallPrint: string                    // plain text, small and grey
}
```

- **The details stay the Markdown template** with merge fields, per-person
  values and line dropping, unchanged.
- **Rendering** is a table with inline styles through `sanitizeEmailHtml`:
  the divider, the logo beside or above the details, the banner under them at
  most 600 px wide and wrapped in its link, then the small print. The pure
  renderer lives where the browser can call it too, so the preview is the
  HTML that will be sent, drawn in `EmailHtmlFrame`.
- **Pictures** keep the signature's own pipeline (`EmailSignatureImage`,
  published when the template is saved). The logo and banner join the
  published set. Rows gain `width` and `height`, read when the template is
  saved, so every signature picture is capped at 600 px with real attributes.
- **Starting designs**: Simple, Logo on the left, With a banner, Compact.
  Offered when the signature is empty and behind "Change design". Choosing
  one sets the layout and, in an empty signature, sample lines with merge
  fields; it never overwrites words somebody wrote.
- **Every address.** `applyToAll` is the default for an address with no
  setting of its own; an address's own switch still wins either way. The
  Signature page says how many addresses sign ("On for 3 of 5 addresses").
- **Doorways.** Where the composer draws the signature and there is none: an
  administrator sees "Add a company signature", anyone managing the address
  sees "The signature is off for this address" with the way to switch it on.
  Nobody else sees anything, as today.

## Agents

- The tool descriptions for `clients_message_prepare`,
  `clients_message_revise`, `clients_reply`, `mailbox_send`, `email_send` and
  `email_trigger_reply` say the body is Markdown and give the three forms.
  Gmail tools keep "plain text".
- A picture is named by the attachment id the agent already holds; a file
  page's read reports its attachment id (add it if it does not).
- A referenced picture or document is a source of the run. The Outbox's
  source admission (`assertOutboxSourcesShareable`) and each send tool's
  existing file check apply to it as to anything else the run read.
- Refusals are sentences the model can act on: which picture or document,
  why, and for an unshared document that a person can share it in Documents
  or that the email can be prepared for the Outbox.
- No tool shares a document by link. That is decision 3, written here so it
  is a decision and not an omission.

## Homes and doorways

| Capability | Home | Doorways |
| --- | --- | --- |
| Pictures, video, documents in an email | the composer's Insert group | Outbox, Clients New email, Draft with AI, Mail compose |
| Company signature | Admin › Email addresses › Signature | the composer's signature area; each address's page |
| Sharing a document by link | the document's Share dialog | the document card in a composer ("Sending shares this by link"); a "Shared by link" mark in Documents; the settings list |

## Contract and tables (tranche 0)

`packages/schemas`:

- `email-media.ts`: `EMAIL_MEDIA_LIMITS`, `EMAIL_PICTURE_MIMES`,
  `parseEmailPictureSource` / `formatEmailPictureSource`,
  `parseEmailDocumentAddress` / `formatEmailDocumentAddress`,
  `EmailInlineImageSchema` (and the old name kept as an alias while callers
  move), `EMAIL_MEDIA_ERROR_CODES`, `EmailMediaRefusalSchema`,
  `EmailLinkPreviewSchema`.
- `email-signature.ts`: `SignatureDesignSchema`, `DEFAULT_SIGNATURE_DESIGN`,
  `design` and `applyToAll` on the template and its update body, `coverage`
  on the overview.
- `document-public-link.ts`: the link, its read (`link`, `canManage`,
  `blockedBy`), the shared-document view, the public paths, the error codes.
- `outbox.ts`: the `media` failure.
- Added while building: the check's request and answer in `email-media.ts`.

Prisma, in one migration set: `EmailBodyImage`, `DocumentPublicLink` (one
active link per page, a partial unique index), `design` and `apply_to_all` on
`email_signature_templates` (existing non-empty templates get
`apply_to_all = false`), `width` and `height` on `email_signature_images`,
and `media` in the Outbox failure `CHECK`.

## Build

One integration branch, `feat/rich-email`, and one pull request from it. Each
tranche works in its own worktree on its own branch from the integration
branch's head, commits only its own files, pushes every commit and reports
its branch and hashes. Nobody but the orchestrator merges or opens the pull
request.

| Tranche | Owns | Wave |
| --- | --- | --- |
| T0 contract | the schemas and migrations above, nothing that behaves | first, alone |
| T1 send pipeline | `email-body.ts`, the new `email-media.ts`, `appendEmailSignature`, `signOutgoingMail`, the inline-image loader, the rendition in `packages/runtime/src/files`, `GET /api/email-media/images/:imageId`, `POST /api/email-media/link-preview`, `POST /api/email-media/check`, every call site in the table above except agent tool handlers, the Outbox `media` failure | 1 |
| T2 document links, server | the link's functions, private and public routes, the setting, the audit, the settings list's read | 1 |
| T3 composer | the shared `MarkdownEditor` picture features, the Insert group on `EmailComposer`, the video and document dialogs, the read-only email view, the Outbox share notice, their i18n and browser suite | 1 |
| T4 shared document page | `/shared/:token`, the Share dialog switch, the "Shared by link" mark, the setting's control and list, their i18n and browser suite | 1 |
| T5 signature | `renderEmailSignature`, `resolveEmailSignature`, the mailbox-setting read, the template routes, the Signature page, the gallery, the doorways, their i18n and tests | 1 |
| T6 agents | tool definitions and handlers, source admission for referenced media, the agent tests | 2 |
| T7 words | the standards, the website docs in every language, the release note, `AGENTS.md` within its line cap | 2 |

Seams: T1 and T5 both edit `packages/team-admin/src/email-signature.ts` and
keep to the functions named. T3 and T4 work against the contract with a
mocked API until T1 and T2 land. `POST /api/email-media/link-preview` uses
`safeFetch` ([egress](../standards/egress.md)): oEmbed for YouTube, Vimeo and
Loom, the page's `og:image` otherwise, at most 5 MB, stored as the caller's
upload.

Every tranche runs its checks on Maxis, on the C: drive, through Turbo with
`DATABASE_URL` exported for database suites, and reports the host and
revision. Browser suites run locally and headless, never in CI. Every
user-visible string ships in all seven admin locales and passes
`pnpm lint:translations`.

Closing pass, by the orchestrator on the integrated branch: root `pnpm lint`,
typecheck, the focused gates of every touched package, the browser suites, a
real conversation in which an agent prepares an email with a picture and a
document for the Outbox and a person sends it to a test mailbox, the received
message's MIME and rendering read at 600 and 360 px in light and dark, the
shared page opened signed out, and before and after pictures for the pull
request.

## Open questions

Neither blocks tranche 0. Each has a default the build follows unless told
otherwise.

1. **Several signatures?** One company signature is the default. If brands,
   languages or departments need their own, the template gets an id and a
   name and each address picks one. It changes the signature tranche only.
2. **Public links on by default?** Default: allowed, and an organisation
   owner can switch them off or lock them. The alternative is off until an
   owner switches them on.
3. **Existing signatures.** Default: a company that already has a signature
   keeps its per-address choices and gets the "every address" switch off. The
   alternative turns it on for everyone at deploy.
