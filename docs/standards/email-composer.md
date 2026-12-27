# The email composer

Every place a person writes or reviews an email draws one component,
`admin/src/components/shared/email-composer/EmailComposer.tsx`: the address
rows, the subject, the body and the company signature it will leave with, in
one frame. A second email form is a defect (Rule zero, check 4).

## Where it is used

| Surface | Component | Body | Signature |
| --- | --- | --- | --- |
| Clients › Outbox, an email | `OutboxMessageEditor` | rich with Insert while editable, read once answered | `CommsEndpointSignature`, from the page (`signatureFor`) |
| Chat email card: frozen approvals | `MailDraftForm` via `MailApprovalForm` | the frozen text part, read-only | split from the text at its `-- ` line |
| Chat email card: Clients **Draft with AI** | `MailDraftForm` via `CommsEmailDraftDialog` | rich with Insert | `ComposerSignature` for the stream's mailbox |
| Mail compose (`/mail/…/compose`, the chat compose doorway) | `ConnectedMailCompose` | rich with Insert for a connected mailbox, plain for Gmail | `ComposerSignature` with the per-email switch |
| Clients › **New email** | `NewCommsConversation` | rich with Insert | `ComposerSignature` for the sender's mailbox |
| Outreach batch, own words | `MessageFields` | rich formatting with normalized merge fields | `CommsEndpointSignature` |
| Outreach template, email wording | `VariantDialog` | rich formatting with normalized merge fields, read-only for readers | sender applies it at send time |

The native apps draw the Outbox email as a full-screen letter with the
formatting bar above the keyboard
([Outbox on a phone](clients-outbox.md#on-a-phone)). The rules below hold there
too: the text is never in a box that scrolls, and the signature is drawn from
the same template and values.

SMS and WhatsApp keep their own text fields; they are not email. The Clients
conversation reply box is the multi-channel quick reply and stays a text box;
its email body is read as Markdown on send like every other. The newsletter is
a designed document with its own block builder.

## Rules

- **A field is either editable or text.** `EmailComposerField` with `onChange`
  is an input under its label; without, it is the value as text. A frozen
  approval never shows a disabled box that looks editable.
- **Required is said, not enforced by the browser.** The label carries an
  `aria-hidden` asterisk and the input `aria-required`; each form validates
  when it is sent and puts the error under its row (`role="alert"`).
- **The body is never short.** An editable body is at least
  `--email-composer-body-min` (16rem) tall and grows with the text; the page
  scrolls, never a box inside it. A read-only body is its natural height.
- **Rich unless the mailbox cannot send it.** `format: 'rich'` uses
  `MarkdownEditor`, with Markdown in and out. Rich surfaces with email media
  authority supply the **Insert** group. Gmail uses the plain text field.
- **Markdown escapes merge fields.** The editor writes `{{first\_name}}`;
  `body.normalize` (`normalizeOutreachTokens`) stores the one spelling while the
  editor keeps its own, so the caret never moves.
- **The signature uses the send renderer.** `ComposerSignature`
  (`features/email-signatures`) reads the template, the address's effective
  setting and the writer's values. The template and address managers see
  [setup actions](email-signatures.md#design-and-coverage) when applicable.
  Mail can override the setting for one email. `CommsEndpointSignature`
  resolves a Clients account to its mailbox.

## Insert and review media

**Picture** chooses an upload from **This computer** or a file in **Documents**.
Select the inserted picture to add or change its link, show a play button,
describe it or remove it. **Video** takes a link or a video from **Documents**
and inserts a still with a play button. The browser tries to capture a still
from a Documents video up to 32 MiB. If capture fails, the file is larger or
a link has no preview, the person can choose a picture. **Document** inserts
a card. The editor remembers the selection and inserts after its block.

The read-only composer uses `MessageMarkdown` with the same `MarkdownPicture`
and `MarkdownDocumentCard` presentation as the editable nodes. The play
overlay in the app previews the button that delivery composites into the
rendition. These components serve composer review and do not change the sent
Clients conversation bubble or hosted Mail reader.

`useEmailMediaCheck` calls [the check route](email-media.md#live-check-and-link-preview)
for a body with media hints, after a 350 ms debounce and on window focus.
The server interprets the Markdown. The hook aborts stale checks and scopes
results to the current team generation and exact message body. Known refusals
block Send or Schedule even if a focus refresh fails. Editing the body clears
the previous result while the new check runs. If that check fails, the notice
explains that send admission will check again. A document that Send will share
has an in-context notice. Outbox review uses the same check for its editable
and read-only drafts.

[Email media](email-media.md) covers preparing and rendering the body for delivery.

## Verification

Focused checks: `@nessie/team-admin` `test/email-body.test.ts` and
`test/email-signature*.test.ts`; `@nessie/schemas` outreach tests; the admin UI
tests `test/email-composer.test.tsx`, `test/outbox-reader-folds.test.tsx`,
`test/mail-approval-failed-read.test.tsx` and
`test/agent-card-one-message.test.tsx` (local only, never CI). Headless
journeys: `test:e2e:outbox`, `test:e2e:connected-mail`,
`test:e2e:clients-email-review` and `test:e2e:outreach`.
The [rich email gates](../testing/focused-gates/rich-email.md) cover Insert,
picture controls and the live check at desktop and phone widths.
