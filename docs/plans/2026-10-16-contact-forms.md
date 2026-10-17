# Contact forms

Status: planned. Builds on [newsletter signup forms](2026-10-16-newsletter-signup-forms.md),
whose snippet, embed script, protection layers, installation detection and
consent path it reuses.

## What the team gets

- Any number of contact forms per team, each with its own fields, its own
  contact list and its own snippet, hosted link and coding-assistant brief,
  exactly as a signup form has.
- Variable fields: single-line text, multi-line message, email, telephone,
  dropdown, radio buttons, one tick box, several tick boxes, and a marketing
  consent tick box ("I agree to receive marketing emails").
- Every submission is kept under the form, writes or updates the person's CRM
  record, and joins the form's list. A team mailbox is told about each one.
- Ticking the marketing box starts the same double opt-in as a signup form:
  the confirmation email goes out, and consent becomes `confirmed` with
  source `contact_form` only when the link is pressed. An unticked box
  records nothing; it never sets `declined`.
- An installed contact form is a website channel in Clients › Channels by
  default, because people who send one expect an answer. A signup form is a
  channel only when the team turns that on.

## Decisions

- **Writing in is not agreeing to marketing, so a contact form's list
  requires consent.** `CommsContactList.consentRequired` is true for a list a
  contact form creates. A campaign to such a list reaches only members whose
  marketing consent is `confirmed`; the rest are skipped and counted as
  `notConfirmed`. A contact form may name only a consent-required list: its
  own, or another contact form's. Lists a team makes or imports keep sending
  as before.
- **The contract** is `packages/schemas/src/contact-forms.ts` and the fixed
  words are `packages/schemas/src/contact-form-words.ts` (English in every
  language until the translation pass).
- **Signup forms narrow to who someone is.** A signup form asks for an email
  address and, optionally, first and last name. Telephone and choice fields
  move to contact forms. Existing signup forms keep any other field they
  already have until it is removed; the field picker offers only the three.
- **One embed script, two form kinds.** `embed.js` reads the form's kind from
  its config. The markup contract keeps the Nessie ids, with
  `nessie-contact-form` in place of `nessie-embedded-subscribe-form`.
- **Its own model, shared machinery.** `ContactForm` and `ContactFormSubmission`
  are separate tables, so a signup's states and a submission's never mix.
  Protection, installation recording, rate limits and the public route
  plumbing are shared modules called by both.
- **Submissions are not Inbox conversations in this version.** Nobody answers
  on the website itself. The submission page offers "Reply by email", which
  opens the email draft with the person's address. Arriving in the Inbox is a
  later step that needs a `web` endpoint provider.
- **Where it lives:** Clients › Contacts › Contact forms, beside the lists the
  forms fill. Signup forms stay in Clients › Newsletter.

## Contract (`@nessie/schemas`, new module `contact-forms.ts`)

- Field kinds: `email`, `text`, `textarea`, `phone`, `select`, `radio`,
  `checkbox`, `checkboxes`, `consent`. Choice kinds carry 1 to 50 options.
  Exactly one required `EMAIL`. At most one `consent` field, never required.
- `ContactFormSchema`: as `NewsletterSignupFormSchema`, plus `notifyConnectionId`
  (the mailbox told of each submission) and the counts `{ total, unread }`.
- `ContactFormSubmissionSchema`: `id`, `formId`, `values` (tag to string or
  string array), `email`, `record` reference, `marketing` (`none`, `pending`,
  `confirmed`), `flags` as the signup flags, `pageOrigin`, `readAt`,
  `createdAt`.
- Public paths under `/api/contact/forms/:id`: `post`, `postJson`, `challenge`,
  `page`, and `embed.js` shared with newsletter.

## Tranches

1. **Server (Opus):** models and migration, CRUD, submissions list and read
   state, public intake with the shared protection and installation modules,
   CRM write and list membership, the consent tick into the signup
   confirmation job, the notify email job.
2. **Embed and worker (Opus):** the contact kind in `embed.js`, the notify
   email renderer, field validation for the new kinds in the browser.
3. **UI (orchestrator):** Clients › Contacts › Contact forms list and page
   with Form, Add to your site and Submissions tabs, the field editor for
   every kind, the narrowed signup field picker, Channels rows, translations,
   fixture suite at 1280 and 390.
4. **nessie.works:** a Contact us page on the landing site with Nessie's own
   contact form, linked from the header and footer.

## Verification

- Schema and renderer tests for every field kind.
- DB tests for intake, CRM write, list membership, the consent tick and the
  protection layers.
- The fixture suite with screenshots at 1280 and 390, and a local run of the
  real form from the landing page against a local API and worker.
