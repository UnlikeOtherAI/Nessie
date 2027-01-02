# Contact forms

A contact form lets people write to a team from the team's own website, an
app or a hosted link. Each submission is kept under the form, writes or
matches the person's CRM record, joins the form's contact list and tells a
team mailbox. It is built on [the signup forms](newsletter-signup-forms.md):
the snippet, the embed script, the protection layers and where a form is
live are the same machinery, called by both kinds. The contract is
`packages/schemas/src/contact-forms.ts`, the fixed words
`contact-form-words.ts`, the tables `ContactForm` and
`ContactFormSubmission`, and the functions
`packages/team-admin/src/contact-form*.ts`.

## A list that requires consent

The [shared list picker](newsletter.md) waits for the contact lists before
allowing creation. A failed read offers Retry and keeps the entered name.

Writing in is not agreeing to marketing. A contact form fills only a list
whose `consentRequired` is true (`comms_contact_lists.consent_required`): its
own, made with the form, or another contact form's. Any other list is refused
with `CONTACT_FORM_LIST_NOT_CONSENTED`. Every list read says whether a list
requires consent (`CommsContactListSchema.consentRequired`).

A campaign to such a list reaches only members whose marketing consent is
`confirmed`, read from the record as the sender reads it; everybody else is
skipped and counted as `notConfirmed`, beside `declined`, in
`NewsletterSkipped` (`newsletterConsentSkip`, `@nessie/team-admin`). A record
whose consent the CRM could not say has not confirmed. Lists a team makes or
imports keep sending to everybody who has not declined, as before.

## A form

- **Every member of the team writes every form of it**, through the
  newsletter route context: the same scope, change gate and refusals as the
  signup forms. A form of another team answers `CONTACT_FORM_NOT_FOUND`. A
  team keeps at most fifty (`CONTACT_FORM_LIMIT`).
- **A new form** takes its title, its button and its fields from
  `CONTACT_FORM_WORDS[language]`, held to the CRM's properties as the person
  creating it reads them (`contactFormStarterFields`): `EMAIL` (required, the
  CRM's email identity), `FNAME` (the CRM's name property), `LNAME` (the same
  name on DeepCRM, whose `personal_name` takes both halves joined), `PHONE` (the CRM's phone), `MESSAGE` (a required `textarea`
  kept on the submission) and `MARKETING` (the consent tick box, never
  required, never a property). A property the CRM has not got leaves its
  field on the submission only. With `listId: null` the form gets its own
  consent-required list, named after it, in the same transaction, counted
  against the team's 200 lists. `channel` is on: people who write in expect an
  answer. The notify mailbox starts as whoever the team's last campaign was
  from, when the person may send from it.
- **A field that names a property is written to it** (`checkContactFormFields`):
  the property exists, is writable and takes the kind — `text` a text or a
  name, `textarea` a text, `phone` a phone, `select` and `radio` a choice with
  only its own options, `email` the email identity — and no property is named
  twice except a person's name. A tick box, several tick boxes and the
  marketing box never name one. Anything else is
  `CONTACT_FORM_FIELD_INVALID` with the tags at fault.
- **The notify mailbox** (`notifyConnectionId`) is one the person may send
  from (`requireNewsletterSender`). A form with none still takes submissions;
  nobody is emailed. `blocked` is `noList` only, when its list was deleted.
- **`recordLocation`**, off by default, keeps
  [roughly where each submission came from](public-form-location.md).
  **`recordIpAddress`**, also off, keeps the sender's IP address as long as the submission.

## A submit

The script posts to `postJson`, a site's plain `<form>` to `post`, and a site
calling `post-json?c=?` gets JSONP from the same address. A body is
urlencoded, a field posted once per ticked value, or JSON with an array for
`checkboxes`. Every answer is `200` and `NewsletterSubscribeResultSchema`
(`{ result, msg, field }`) in the form's language, from
`CONTACT_FORM_WORDS[language].errors`. A submit meets, in order:

1. the form exists and has a list (`notAccepting`);
2. the honeypot (`contactFormHoneypotName`) is empty — a filled one is
   answered as a success and nothing is kept;
3. the limits, the proof of work and the team's managed challenge, exactly as
   a signup form's (`guardPublicFormSubmit`, under the contact buckets below;
   `tooMany`, `challenge`);
4. `EMAIL` is one address a mail server takes (`email`);
5. every field as its kind takes it (`readContactFormSubmit`): a required one
   has a value; a single-line field is at most `fieldValueCharacters` and a
   `textarea` at most `messageCharacters` (`tooLong`); a dropdown or radio
   choice is one offered value, `checkboxes` any offered values, each once,
   kept in the form's order; a tick box is `yes` or absent (`required` with
   the field otherwise). Tags the form does not have are not read.
6. a ticked marketing box is held to the address's confirmation-email limits
   (`tooMany`), counted only then.

Then one `ContactFormSubmission` with every answer and the list the form filled
then (`list_id`, set by a database trigger), in one transaction with
its `contact.form-submitted` job and, for a ticked box, `marketing: 'pending'`
and its `contact.marketing-confirmation` job. `source` is `page` for Nessie's
hosted page, `embed` for a page that said where it was, `api` for a post from
no page; `flags` are the signup flags (`disposable`, `fast`, and `repeated`
for an address that came to any of the team's contact forms in the last
day). A plain post is answered `303`: to the form's `redirectUrl`, else the
admin's `sentPage?email=`, or to `page?error=<key>&field=<tag>`.

## The marketing link

The confirmation email links `confirm/:token`, a `contactMarketing` token of
`newsletter-tokens.ts`. Pressing it makes a `pending` submission `confirmed`,
lifts the person's own unsubscribes from the submission's list and from every
newsletter — it is their *Subscribe again* — and queues
`newsletter.consent-write` with state `confirmed`, source `contact_form` and
the `submissionId`. It lands on the admin's `confirmedPage?email=`; pressed
again it lands there and changes nothing; a lapsed one, or a box never
ticked, lands on `invalidPage`; a token that names nobody is `404`. A link
checker's `HEAD` is told where it leads and confirms nothing. Nothing a
contact form does ever records `declined`.

The hosted receipt and confirmation name the email address, never the form title as a sender.
An invalid confirmation links back to the same form by its title only while it accepts messages.
The link carries no address or token and submitting a message remains a separate action.

## After a submit

`contact.form-submitted` (`worker/src/control/contact/form-submitted.ts`)
settles two steps on the row, so a retry does only what is left:

- **The record.** DeepCRM is the only CRM store; a team with no authority
  keeps the submission and nobody's record. The record is made or matched
  from the email and the fields that name a property, as a signup's is
  (`submissionIntake`), through DeepCRM's subject-attested `crm_intake_submit`
  (`intake-deepcrm.ts`), which asserts no consent. DeepCRM makes the person, or
  pairs them with the one person who has that email or phone: it fills what was
  empty, adds a new email or phone beside the old, and replaces nothing. The
  form's id and name go along as the source, so the CRM record and its
  activity say which form somebody came through; the message itself does not go.
  A value DeepCRM refuses (a phone with no country code, an archived field) is
  left out and stays on the submission, and the rest is submitted. An email and
  a phone that belong to different people are held in DeepCRM for somebody to
  decide, and the submission is `duplicate` until then. Never write a mapped
  field with `crm_consent_set`: it takes a name and an email only. The written or matched record is named on the submission and joins the
  submission's list, whatever the form points at by then, through `addContactListMembers`, in one transaction
  (`settleSubmissionRecord`). A refusal is kept as `recordBlockedCode`
  (`approvalRequired`, `denied`, `duplicate`, `invalid`); a CRM that does not
  answer is asked again on the signup schedule for a day, then `unavailable`.
  Its queue attempt budget spans that schedule; the minute sweep requeues a
  dead job if the record or notification is still unsettled. The row's settled
  steps prevent a second notification or list addition. A historical HubSpot
  authority is unavailable and follows that same schedule without reading its
  credential or sending a request. Its references and submission stay intact;
  agents use the ordinary HubSpot connector for authorized transfers.
- **The note to the team.** Sent through the notify mailbox to that mailbox's
  own address, From the team's name, with `Reply-To` the person who wrote
  (`renderContactFormNotifyEmail`, `notifyEmail` words): who wrote through
  which form, every answer under its label, a choice by its label, and
  whether they asked for news. It does not wait for the CRM.

A confirmed marketing box's consent write (`crm_consent_set`) makes the record
from the name and the email when nobody has the address yet, and names it and
joins the list the same way. If the submission's own write has not got through
by then, it goes first.

## The emails

Both are sent as a signup's confirmation is (`sendSubmissionEmail`): the
mailbox read afresh, the row claimed (`notify_claimed_at`,
`marketing_claimed_at`) before the message is handed over, stamped
(`notified_at`, `marketing_sent_at`) after, and a claim past five minutes
taken over. A form with no mailbox sends nothing and the row says
`noMailbox`; an address refused for good is `refused`; a mailbox that needs a
person or a server that says "not now" is tried again for a day, then
`unsent`. `contact.marketing-confirmation` sends
`renderContactFormMarketingEmail`: the signup confirmation's shape
(`renderPublicFormConfirmationEmail`) in the `marketingEmail` words, with one
button, no pixel, no counted link and no `List-Unsubscribe`.

## Kept for a year

The newsletter sweep's tick (`sweepContactForms`) lapses a `pending` marketing
confirmation `confirmationDays` after the submission — the submission stays
— and deletes submissions older than `submissionKeptDays` with every answer;
the CRM record and its place on the list stay. Each statement takes a bounded
batch `FOR UPDATE SKIP LOCKED`, and a confirmation a live worker is sending is
left to it.

## Limits

Handler-applied, on the API's limiter, failing open, as the signup forms'
are; refusals are the form's own words:

| Bucket | Key | Default |
| --- | --- | --- |
| `contactSubmitIp` | the place a submit with a solved challenge comes from | 20 a minute |
| `contactSubmitPlainIp` | the place a plain submit comes from | 5 a minute |
| `contactSubmitForm` | the form | 600 an hour |
| `contactMarketingAddress` | the address, when a marketing email would go | 1 in five minutes |
| `contactMarketingAddressDay` | the address, when a marketing email would go | 5 a day |
| `contactChallengeIp` | the place a challenge is asked from (a `429`) | 60 a minute |

## The embed script

One `embed.js` serves both kinds; the config a snippet pushes says which
(`kind: 'contact'`, `ContactFormEmbedConfig`, documented in
[the signup forms' standard](newsletter-signup-forms.md#the-confirmation-email-and-the-embed-script)).
A contact form fetches its challenge from `CONTACT_FORM_PUBLIC_PATHS.challenge`,
checks each field by its kind before posting — a required text, choice or
message filled, a required radio or `checkboxes` list with one ticked, a
required tick box ticked, the email's shape, a `textarea` no longer than
`limits.message` and any other field than `limits.value` — and marks an
option list's `fieldset`, or a tick box under its label. It posts every field
as the browser would: `checkboxes` once per ticked value, a tick box as
`yes`, an unticked box left out.

## Where it lives and where it is live

Installation is recorded exactly as a signup form's
(`recordPublicFormSeen(…, 'contact', …)`): first seen, last seen and up to
twenty origins in the order first seen. An installed contact form is a
Clients › Channels row while `channel` is on.

## Routes

Signed in (`CONTACT_FORM_ROUTES`): `GET` and `POST /api/v1/comms/contact-forms`;
`GET`, `PATCH` and `DELETE /:id`; `GET /:id/submissions` (newest first, by
`all`, `unread` or `marketing`, `q` over the address and the typed name, a
cursor, and the strip's counts for the whole form); `GET`
`/:id/submissions/:submissionId`; `PATCH` it with `{ read: true }` to mark it
read by the person, once, with no way back; `DELETE` it (the CRM is not
touched). Forms are audited when created, changed and deleted, a submission
when taken out (`comms.contact_form.*`) — by setting name, never by what
anybody wrote.

The web list hides previous matches when a search or filter changes, including
the delay before a search is sent. Opening a message marks it read for the team.
Delete confirmation belongs to that open message and ends when it closes.
While deletion is pending the dialog stays open until the request resolves.

Public (`CONTACT_FORM_PUBLIC_PATHS`): `GET /api/contact/forms/:id/public` and
`/challenge`, `POST /api/contact/post`, `POST` and `GET
/api/contact/post-json`, and `GET /api/contact/confirm/:token`. The form
read, the challenge and `post-json` answer any site without credentials; the
confirm link's token is redacted from request logs.

## MCP

- `clients_read` grants `nessie_contactform_list`, `nessie_contactform_get`
  (including `embedCode` and `pageUrl`), `nessie_contactform_submission_list`
  and `nessie_contactform_submission_get`.
- `clients_write` grants `nessie_contactform_create`, `nessie_contactform_update`,
  `nessie_contactform_delete`, `nessie_contactform_submission_acknowledge`
  and `nessie_contactform_submission_delete`. Forms fill consent-required
  lists. Deleting a submission keeps the CRM record and its list membership.

To change fields, read the form and send the complete ordered array in
`changes.fields`. Enter challenge keys in Clients › Newsletter › Settings.
If the keys are missing when a tool enables a challenge, its refusal includes
`challengeSetupUrl` for the person to open.

## Verification

`test:contact-forms` through Turbo with `DATABASE_URL` exported, on
`@nessie/api` (the routes, the public intake, its protection, the
submissions, the marketing link, the audience rule and the embed script) and
`@nessie/worker` (the jobs, the consent write and the sweep). The signup
forms' `test:newsletter` covers the shared machinery from the other side.
