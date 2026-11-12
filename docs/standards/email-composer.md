# The email composer

Every place a person writes or reviews an email draws one component,
`admin/src/components/shared/email-composer/EmailComposer.tsx`: the address
rows, the subject, the body and the company signature it will leave with, in
one frame. A second email form is a defect (Rule zero, check 4).

## Where it is used

| Surface | Component | Body | Signature |
| --- | --- | --- | --- |
| Clients › Outbox, an email | `OutboxMessageEditor` | rich while it waits, read once answered | `CommsEndpointSignature`, from the page (`signatureFor`) |
| Chat email card: frozen approvals | `MailDraftForm` via `MailApprovalForm` | the frozen text part, read-only | split from the text at its `-- ` line |
| Chat email card: Clients *Draft with AI* | `MailDraftForm` via `CommsEmailDraftDialog` | rich | `ComposerSignature` for the stream's mailbox |
| Mail compose (`/mail/…/compose`, the chat compose doorway) | `ConnectedMailCompose` | rich for a mailbox, plain for Gmail | `ComposerSignature` with the per-email switch |
| Clients › New email | `NewCommsConversation` | rich | `ComposerSignature` for the sender's mailbox |
| Outreach batch, own words | `MessageFields` | rich, merge fields normalized | `CommsEndpointSignature` |
| Outreach template, email wording | `VariantDialog` | rich, merge fields normalized; read-only for readers | none: each sender signs at send |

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
- **Rich unless the mailbox cannot send it.** `format: 'rich'` is the shared
  `MarkdownEditor` (Markdown in, Markdown out; no image upload, since a
  recipient cannot open an attachment link). `format: 'plain'` is a text field,
  for Gmail drafts, which Nessie sends as plain text only.
- **Markdown escapes merge fields.** The editor writes `{{first\_name}}`;
  `body.normalize` (`normalizeOutreachTokens`) stores the one spelling while the
  editor keeps its own, so the caret never moves.
- **The signature is drawn as it will be sent.** `ComposerSignature`
  (`features/email-signatures`) reads the template, the mailbox's switch and
  the writer's own values, and draws nothing while the company has no template
  or the mailbox's setting cannot be read. Where the writer may choose for one
  email (Mail), it carries the switch. `CommsEndpointSignature` resolves a
  Clients account to its mailbox for surfaces that know only the account.

How the body leaves — Markdown to an HTML part and a readable text part — is in
[email signatures → The body](email-signatures.md#the-body).

## Verification

Focused checks: `@nessie/team-admin` `test/email-body.test.ts` and
`test/email-signature*.test.ts`; `@nessie/schemas` outreach tests; the admin UI
tests `test/email-composer.test.tsx`, `test/outbox-reader-folds.test.tsx`,
`test/mail-approval-failed-read.test.tsx` and
`test/agent-card-one-message.test.tsx` (local only, never CI). Headless
journeys: `test:e2e:outbox`, `test:e2e:connected-mail`,
`test:e2e:clients-email-review` and `test:e2e:outreach`.
