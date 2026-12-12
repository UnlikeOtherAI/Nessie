# Newsletter signup forms

A signup form lets people put themselves on one of a team's contact lists
from the team's own website, an app or a hosted link. This standard is the
signup chapter of [the newsletter standard](newsletter.md), which owns
campaigns, sending, the people and who may do what.

## New subscriber alerts

The member-facing home is **Clients › Newsletter › Settings › New subscriber
alerts**. A member chooses alerts for themselves in the selected team: off
(default), a Nessie agent message, or email; and each new subscriber,
daily digest, or weekly digest. Agent messages come from the member's own
Personal Assistant by default, or from a selected agent they may use in that
team. The setting stores only the member's stable
local product reference and selected IANA timezone. In a UOA-bound team,
delivery rechecks current UOA entitlement and membership and reads the
recipient's current email from UOA's live team roster by stable subject;
Nessie's local profile mirror is never an email authority.

A subscriber event exists only when confirmed consent has produced a **new**
contact-list membership. A replay or a person already on the list creates no
event. A contact form's marketing confirmation also counts when its submission
created a new list membership; its pending marketing state does not. The
source set is these two website forms: a manual import or CRM list edit has no
form-confirmation proof here and does not make a subscriber alert. The
event and its source row are committed together. A worker turns the event
into unique per-member delivery receipts; digest cursors and their receipts
move together. A changed preference starts a new window so old pending
events cannot be delivered under the new choice.

At delivery, the worker resolves the member's private Personal Assistant home
or the selected eligible agent's private DM in that team. It rechecks both
membership and agent access at that moment, then passes the receipt's stable ID,
a deterministic subscriber summary, recipient-only user basis and a quiet or
normal push mode to `persistScheduledAgentMessage`. That helper commits the
assistant Message and its durable realtime/push outbox with the receipt, so a
replica or retry cannot create another conversation message. The member can
open the same conversation and reply to the Personal Assistant or chosen agent.
The summary is fixed English copy; delivering it does not start a model run.

Agent messages are due after **midnight on the next weekday in that member's
saved timezone**. Before 07:00, the member's fresh foreground activity and
heartbeat cause the message to appear without an overnight push; if they stay
offline, the message is due at 07:00 and remains available whenever
they next open Nessie. Friday and weekend subscribers appear on Monday;
an immediate subscriber who joins between weekday midnight and 07:00 is due
at that signup's own time, so an active member can receive it that morning.
Monday's daily digest covers Friday through Sunday. A worker recovering after
07:01 local defers any undelivered message to the next weekday window rather
than first posting it during the day. A separate 15-second notification sweep
targets the 07:00 local minute; campaign work and SMTP batches have independent
guards, so they cannot hold that sweep. An outage or delayed notification sweep
across that minute misses that day's target. If a selected agent becomes
unavailable, its undelivered receipts are skipped and Settings reports that
the member must choose another
agent or return to their Personal Assistant. Email messages
are spread over five-minute slots from **01:00 to before 04:00** in the same
timezone. A delayed or retried worker checks that local window immediately
before SMTP and defers to the next one outside it. Daily digests run each day;
weekly digests run on Monday. A digest with zero new subscribers creates no
alert. The source form's active team mailbox sends the alert; if that mailbox
is missing or disconnected, another active mailbox in the same team is chosen
by stable ID. With no active team mailbox, the receipt waits for the next
email window and Settings shows an unavailable-email warning until a mailbox
recovers. That warning checks for an active same-team mailbox with a stored
credential; it does not claim the remote SMTP server is reachable. Both
channels use bounded worker batches. Distinct source and window
keys prevent replay duplicates, and an ambiguous SMTP outcome is recorded as
unknown rather than sent twice. The default timezone until a member saves
their browser's IANA zone is Europe/London.

## The forms

Clients › Newsletter › Signup forms lets people put themselves on one of the
team's contact lists: a snippet the team pastes into its own site, a hosted
page it links to from anywhere, or a form a coding assistant wires by hand
from the brief. Whoever fills one in gets one confirmation email and joins the
list only after pressing the link in it — double opt-in, always, because the
confirmation is what makes an address the person's own. The contract is
`packages/schemas/src/newsletter-signup.ts`; the tables are
`NewsletterSignupForm` and `NewsletterSignup`; the functions are
`packages/team-admin/src/newsletter-signup-*.ts`.

- **Form**: the team's, for one list, sent from one team mailbox, in one
  language. **Signup**: one row per address per form (`@@unique([formId,
  email])`), `pending` → `confirmed` → `added`, or `blocked` with a
  `blockedCode`, or `expired`. It holds what was typed (`values`) only until
  the record is written; from then on it names the record by reference.
- **Fixed words**: `NEWSLETTER_SIGNUP_WORDS`, per `UiLanguage`. The words
  around a form — the required marker, every answer a submit gets, the
  confirmation email, the hosted pages — are shown to the world by code with
  no session and no admin catalogue, so they live in one table the
  renderer, the embed script, the public routes and the worker all read. A
  new form takes its title, its button and its email field's label from the
  table in its language; the team may change all three.

### A form

- **Every member of the team writes every form of it**, as with campaigns; a
  form of another team answers `NEWSLETTER_FORM_NOT_FOUND`. A team keeps at
  most fifty (`NEWSLETTER_FORM_LIMIT`).
- **A field is a promise to write a CRM property**, so a form asks only for
  what the CRM lets the person saving it write. `GET …/forms/properties` is
  the import's own reading of the CRM (`properties()`, through the import's
  gate, `requireCustomerImportAuthority`), narrowed to the writable `text`,
  `personal_name`, `email`, `phone` and `enum` properties, a choice's options
  cut to fifty. A save of `fields` is held to the same reading
  (`checkNewsletterSignupFields`): the property exists, is writable and is
  asked for in its own kind (`newsletterSignupFieldKindFor`); the email field
  is the CRM's email identity, which duplicates are found by; a choice offers
  only the property's own options; and no property is asked twice except a
  person's name, whose given and family name are joined in field order.
  Anything else is `NEWSLETTER_FORM_FIELD_INVALID` with the tags at fault.
- **A new form sends from whoever the team's last campaign was from**, when
  the person creating it may send from that mailbox (`newsletterLastFrom`); a
  mailbox is chosen through `requireNewsletterSender`, and a list must be the
  team's (`NEWSLETTER_LIST_NOT_FOUND`).
- **`blocked` says why a form takes nobody**: `noList` when its list was
  deleted, `noSender` when it has no mailbox of the team's that is switched
  on. A mailbox that needs reconnecting still counts — the email waits for it,
  as a newsletter does, rather than the form turning people away. While
  `blocked` is set the public routes answer `words.errors.notAccepting` and
  the public form says `accepting: false`.

### A submit

The script posts the form to `post-json`, a site's plain `<form>` posts to
`post`, and a site that called Mailchimp with `post-json?c=?` gets JSONP from
the same address. Every answer is `200` and `NewsletterSubscribeResultSchema`
(`{ result, msg, field }`) in the form's language, with `field` naming the
input at fault; only a form that is not there answers `404`, and only on the
form read. A submit meets, in order:

1. the form exists and is not `blocked` (`words.errors.notAccepting`);
2. the honeypot (`newsletterSignupHoneypotName`) is empty — a filled one is
   answered as a success and nothing is kept;
3. the limits below (`words.errors.tooMany`), then the proof of work and the
   team's managed challenge ([keeping the forms clean](#keeping-the-forms-clean),
   `words.errors.challenge`);
4. `EMAIL` is one bare address a mail server takes (`normalizeOutboundAddress`;
   `words.errors.email`, `field: 'EMAIL'`);
5. every required field has a value, none is longer than
   `fieldValueCharacters`, and a choice is one of its options
   (`words.errors.required` with the field); tags the form does not have are
   not read;
6. an address the team's mail bounced from for good is refused as
   `words.errors.email`; one that unsubscribed may sign up again.

Then the address's one row (`recordNewsletterSignup`): none — a `pending`
row, its confirmation email and a consent write; `pending` — the new values
and another email, at most one per address per five minutes; `expired` — a
new signup on the same row, with its own days to confirm; `confirmed`,
`added` or `blocked` — `words.alreadySubscribed`, and nothing changes.
`source` is `hosted` when the request's `Origin` (or `Referer`) is the
admin's, else `embed`; `pageOrigin` is that page's host.

A plain post is answered `303`: to the admin's `sentPage?email=` (with
`&already=1` for somebody already in), or to `page?error=<key>&field=<tag>`,
where `<key>` names the entry of `words.errors` the page shows. A JSONP
callback is a name (`[A-Za-z_$][\w$]{0,63}`), never code, and the answer is
`application/javascript`.

### Confirming

The confirmation email links `…/subscribe/confirm/:token`, a `signup` token
of `newsletter-tokens.ts`. Pressing it makes a `pending` row `confirmed`,
lifts the person's own stops on the form's list and on every newsletter — it
is their *Subscribe again* — and queues their consent; a bounce stays. It
lands on the form's own `redirectUrl`, else the admin's `confirmedPage`. A
link pressed again lands in the same place and changes nothing; an expired
signup's lands on `invalidPage`; a token that names nobody is `404`
(`NEWSLETTER_SIGNUP_LINK_INVALID`). A link checker's `HEAD` is told where the
link leads and confirms nobody.

### Consent

Whether a person may be sent marketing is a fact of the person, kept in the
CRM with three values: `not_confirmed` (never confirmed — imported people,
and a signup whose link is not pressed yet), `confirmed` (they pressed the
link, or a colleague recorded consent they hold), `declined` (they left every
newsletter, or asked not to be written to). DeepCRM keeps it in three system
attributes of the person (`NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES`), and
`declined` is also its own do-not-contact entry, so every product that asks
DeepCRM hears it. HubSpot is only an agent connector and receives no automatic
consent writes from Nessie.

- **It moves on the person's own act, at once.** Signing up, pressing the
  link, unsubscribing from everything and subscribing again each queue one
  `newsletter.consent-write` job (`enqueueNewsletterConsentWrite`) in the
  transaction that made the act durable here, named by the team, a hash of
  the address and the moment. The worker writes it, and for a signup the
  record and its place on the list, through DeepCRM's subject-attested call —
  Nessie's app key and a context saying `actor: "subject"` for the one tool,
  with no person and no delegation (`subjectToolCallHeaders`,
  `createDeepCrmSubjectToolCall`). Nothing waits for
  a colleague to open a page.

  | The act | The job |
  | --- | --- |
  | A submit that makes a `pending` row (or starts an expired one again) | `not_confirmed`, `signup_form`, with the signup and the form |
  | Pressing the confirmation link | `confirmed`, `signup_form`, with the signup and the form |
  | Unsubscribing from every newsletter (`scope: 'all'`) | `declined`, `unsubscribe` |
  | *Subscribe again* on the unsubscribe page | `confirmed`, `resubscribe` |

  Leaving one list and resending a pending person's email queue nothing.
- **A colleague reads and sets it as themselves.** The record page's
  `GET …/records/:recordId` carries `consent`, read from the record as the
  person looking, never from a cache (`null` when the CRM could not say). `PUT
  …/records/:recordId/consent` (`NewsletterConsentUpdateSchema`) records it in
  the CRM as them, as `manual` — DeepCRM's `crm_consent_set` under their
  delegation — and `confirmed` needs where the
  consent came from. The audit names the state, never the reason's words.
- **The audience leaves out `declined`**, read from the record as the sender
  reads it, and counts them in `skipped.declined`. `not_confirmed` people
  still receive, as imported lists always have: the state is evidence, not a
  gate.

### Limits

Through the API's limiter (`services/rate-limit.ts`), on its fixed windows,
failing open, handler-applied so a refusal is the form's own words rather
than a `429`:

| Bucket | Key | Default |
| --- | --- | --- |
| `newsletterSubscribeIp` | the place a submit with a solved challenge comes from | 20 a minute |
| `newsletterSubscribePlainIp` | the place a plain submit comes from | 5 a minute |
| `newsletterSubscribeForm` | the form | 600 an hour |
| `newsletterSignupAddress` | the address, when an email would go | 1 in five minutes |
| `newsletterSignupAddressDay` | the address, when an email would go | 5 a day |
| `newsletterChallengeIp` | the place a challenge is asked from (a `429`, not words) | 60 a minute |

A place over its limit does not spend the form's. The public routes still
count against the `publicRouteIp` floor every public route has.

### Any site may read and post

The form read, the challenge and `post-json` (with its preflight) answer
`Access-Control-Allow-Origin: *`, without credentials, allowing the one
`content-type` header the script sends. They say so in their own route
`config.cors`, which the API's single `@fastify/cors` registration
(`createApiCorsOptions`) reads over its allow-list; every other route answers
that allow-list exactly as before. The answers carry nothing of anybody's
session.

### Keeping the forms clean

Every public form is protected by layers that run on Nessie's own servers and
send nothing to anybody. They are one set of functions —
`api/src/services/comms/public-forms/` (`guardPublicFormSubmit`, the proof of
work, the managed challenge) and `api/src/routes/public-form-routes.ts` (the
CORS, JSONP and installation plumbing) — which signup forms and
[contact forms](contact-forms.md) call with buckets of their own; a team that wants a managed challenge as well brings
its own Turnstile or hCaptcha keys. A challenge proves work, not a person, so
passing one never lifts a limit, and every refusal is the one generic
`words.errors.challenge` or `words.errors.tooMany`: a bot learns nothing from
`msg`. The rules, in the order a submit meets them:

| Layer | Rule |
| --- | --- |
| Honeypot | `b_<id>` not empty → answered as a success, nothing kept |
| Limits | per place 20 a minute with a solved challenge, 5 without (`newsletterSubscribeIp`, `newsletterSubscribePlainIp`); per form 600 an hour |
| Proof of work | `GET /api/newsletter/forms/:id/challenge` answers an ALTCHA challenge (`altcha-lib`, `PBKDF2/SHA-256`, cost 5000, counter 5000–10000, ten minutes, signed with keys derived from `NESSIE_AUTH_SECRET`, naming the form and the moment it was issued). The script posts the solution as `altcha`; the routes verify it, refuse one that is forged, expired, for another form or handed in under three seconds after issue, and spend it once in `public_form_challenges` (by its signature; the sweep forgets expired rows, `sweepPublicFormChallenges`) |
| Plain post | a post with no `altcha` is the no-script path: allowed under the tighter limit, and refused by a form that asks for a managed challenge |
| Managed challenge | a form with `challenge` on and a team provider: the token in `cf-turnstile-response` or `h-captcha-response` is checked at the provider's siteverify through `safeFetch`, five seconds, no answer is a refusal; `success` is required, and for Turnstile the answer's `hostname` must be the posting page's host |
| Confirmation emails | per address one in five minutes and five a day (`newsletterSignupAddress`, `newsletterSignupAddressDay`), counted only when an email would go |
| Flags | never a refusal; the Signups tab shows them: `disposable` (the registrable domain is on `disposable-email-domains-js`), `fast` (solved within three to five seconds), `repeated` (the address came to one of the team's forms in the last day) |

The built-in layers do not stop a slow, spread-out list of strangers'
addresses: each one passes the limits, and each one costs a confirmation email
from the team's mailbox. In November 2026 that sent about 850 emails to
addresses nobody confirmed from the nessie.works form, and the receiving
Proofpoint systems blocked the mail server's address for every domain it sends
for. A form on a public site therefore asks the managed challenge as soon as it
is announced anywhere. The nessie.works form does (Cloudflare Turnstile, the
team's own widget): its snippet in `web/src/home/newsletter-snippet.ts` carries
the widget and Cloudflare's script, and the site's page policy in
`infrastructure/docker/web-nginx.conf` names `challenges.cloudflare.com` for
scripts, frames and connections. A site that adds the widget without the policy
shows a form nobody can submit.

A team's provider, site key and secret are Newsletter › Settings
(`NewsletterSettingsSchema.challenge`). The secret is sealed in the secret
store the moment it is written and only its reference is kept
(`challengeSecretRef`); settings answer `secretSet`, never the secret. A new
site key keeps the secret; another provider comes with its own secret, which
replaces the held one, and without one it is refused
(`NEWSLETTER_CHALLENGE_NOT_CONFIGURED`), so no write erases the secret while
forms still ask for the challenge; removing the provider drops both and turns
the challenge off on every form of the team. A
form may ask for the challenge only while the team holds a provider's key and
secret (`NEWSLETTER_CHALLENGE_NOT_CONFIGURED`); the public form says which
widget to draw (`challenge: { provider, siteKey }`).

### Where a form is live

A form is installed when its snippet runs on a real page: the script asks for
its challenge as the page loads, and a post counts too. The challenge and post
routes take the page's origin from `Origin`, else the `Referer`'s origin, and
note it on the form (`installation`: first and last seen, up to twenty origins
in the order first seen) in one conditional statement, at most once an hour
for an origin already known (`recordPublicFormSeen`, which contact forms
share). Outside a
browser an `Origin` can be forged, so a later caller only adds to the list and
never renames the channel, which is named after the first; once twenty are
held, new origins are dropped. The challenge route answers a place at most 60
times a minute (`newsletterChallengeIp`), since it writes. Nessie's own hosted page and
the admin's preview never count, nor does a page with an opaque origin; in
production neither does a developer's `localhost`. Recording is a by-product
of answering the page: its failure never fails the request. An installed form
is listed under Clients › Channels only when the team turns `channel` on — a
signup does not ask to be contacted — and is recorded either way.

A new form created with no list (`listId: null`) gets a contact list of its
own, named after the form (with " (2)", " (3)"… when the team has that name),
in the same transaction, so the form is that list's one source; it counts
against the team's 200 lists like any other.

### Routes

Signed in, under `/api/v1/comms/newsletter`, through the newsletter route
context: `GET` and `POST /forms`; `GET /forms/properties`; `GET`, `PATCH`
and `DELETE /forms/:id`; `GET /forms/:id/signups` (newest first, by state,
`q` over the address and the typed name, paged by when they signed up);
`POST /forms/:id/signups/:signupId/resend` (a pending person's email again,
`NEWSLETTER_SIGNUP_NOT_PENDING` otherwise); `DELETE
/forms/:id/signups/:signupId` (the row goes; the CRM is not touched); `GET
/records/:recordId` and `PUT /records/:recordId/consent`. Forms are audited
when created, changed and deleted, a signup when a colleague takes it out,
and consent when a colleague sets it — by field name and state, never by
what anybody typed.


## The confirmation email and the embed script

The rest of the signup forms — the form, its fields and the public routes —
are the plan's (`docs/plans/2026-10-16-newsletter-signup-forms.md`) until their
chapter lands here. This is the part no request waits for, and the script.

- **One confirmation email per ask.** Every submit that makes or revives a
  pending signup, and every Resend, raises `confirmationCount` and queues
  `newsletter.signup-confirmation` with that count
  (`NewsletterSignupConfirmationJobSchema`). The job
  (`worker/src/control/newsletter/signup-confirmation.ts`) sends nothing for a
  signup that is no longer `pending`, or whose count is above the job's: that
  job is a resend's older twin, and the resend's own job answers it.
- **It is one transactional email.** `renderNewsletterSignupConfirmationEmail`
  (`@nessie/schemas`) draws it from `NEWSLETTER_SIGNUP_WORDS[form.language].email`
  — the team's name, the lead, one button, the "not you" line, then the
  "because" line with the team's postal address under it, as a newsletter's
  footer carries it — with a plain-text twin. The button is the signup's
  confirm link on the API origin (`issueNewsletterSignupToken`, the `signup`
  token kind). No open pixel, no counted link, no `List-Unsubscribe`.
- **Through the form's mailbox, read as a campaign's is.** `resolveNewsletterSender`
  reads the form's `senderConnectionId`: the team's own, active mailbox, or
  nothing. The From name is the team's.
- **Claimed, sent, stamped.** The row is claimed by a conditional update of
  `claimed_at` before the message is handed over, so two workers never send it
  at once; a job that finds another worker's live claim waits it out in the
  queue, and a claim past five minutes was left by a worker that is gone and is
  taken over. An accepted message sets `confirmation_sent_at` (and
  `updated_at`) and lets the claim go. A job that finds an email accepted since
  it fell due (`QueueJob.enqueuedAt`) sends nothing, so a lost acknowledgement
  does not send it twice.
- **What the mail server's answer does.** A "not now" (`classifySmtpRefusal`'s
  `notNow`, or any `4yz`), a connection that fails, and a mailbox that needs a
  person — none chosen, gone, not active, its password refused (which marks it
  for reconnecting) — are tried again by the queue (`QueueRetryAfterError`)
  after one minute, doubling, never more than six hours apart, for one day;
  then the signup is left pending and unclaimed, and the failure is logged. A
  `5yz` to `RCPT` is the address refused for good: nothing is tried again.
- **A dead queue job is not the end of an accepted form.** Public signup
  confirmation and consent jobs have an attempt budget long enough for that
  day of backoff. The minute sweep requeues a dead confirmation job only while
  its current pending signup has never had a confirmation email accepted, and
  a dead consent job only while its signup still needs that act. A live job
  prevents a replacement, and a ten-minute key makes simultaneous sweeps one
  recovery. This also repairs submissions stranded by a missing deployment
  setting after the setting is restored.
- **The sweep forgets who never confirmed.** The newsletter sweep's pass
  (`signup-sweep.ts`) turns a `pending` signup nobody has written to for
  `confirmationDays` into `expired`, and deletes an `expired` one nobody has
  written to for ninety days. The clock is `updated_at` — made, submitted again,
  resent, or its email sent — and the sweep's own writes leave it as it was.
  Each statement takes a bounded batch `FOR UPDATE SKIP LOCKED`.
- **Consent is written on the person's own act** (`newsletter.consent-write`,
  `worker/src/control/newsletter/consent-write.ts`). The team's CRM authority
  decides where; a team with none writes nothing. DeepCRM takes one
  subject-attested `crm_consent_set` (state, source, `at`, an idempotency key
  per act, and for a signup `create.data` from the form's own fields: a name
  asked twice joined as one `personal_name`). The call's `email` argument is
  the sole source of the address: DeepCRM fills its email attribute as a scalar
  or array according to its schema, so Nessie does not put a scalar email in
  `create.data` for a multi-value attribute;
  historical HubSpot bindings refuse before reading credentials or making a
  request. Their unresolved signups follow the existing retry/block lifecycle.
  A signup job acts only on the row in the state it expects: `not_confirmed`
  records the record on a `pending` row, `confirmed` adds it to the form's list
  through `addContactListMembers` (`@nessie/team-admin`, the one membership
  writer) and marks the row `added` with nothing typed kept. A refusal blocks
  the row as `approvalRequired`, `denied`, `invalid` or `duplicate`, a gone list
  as `noList`, and a CRM that does not answer is asked again on the
  confirmation email's schedule for a day, then `unavailable`.
- **The embed script** is one dependency-free ES5 file,
  `api/src/newsletter-embed/embed.js`, served at `GET /api/newsletter/embed.js`
  (public, `application/javascript`, `cache-control: public, max-age=3600`,
  `nosniff`). The API's build writes it minified into `dist`
  (`api/scripts/copy-static.mjs`, esbuild, ES5 in and out), which is what sites
  download and what the 8 KB budget holds; the dev server serves the source.
  The route reads it once at start. It takes up the configs queued on
  `window.nessieSignup` and replaces `push`, so the snippet's two scripts may
  run in either order, and a second copy of it does nothing. One script serves
  both kinds of public form, and the config says which:

  | Config | Pushed by | Shape |
  | --- | --- | --- |
  | A signup form | `renderNewsletterSignupScripts` | `{ id, fields: [{ kind, label, required, tag }], successMessage, words: { email, failed, required } }`, no `kind` |
  | A contact form | `renderContactFormScripts` (`ContactFormEmbedConfig`) | `{ kind: 'contact', id, fields: [{ kind, label, options, required, tag }], limits: { message, value }, successMessage, words: { email, failed, required, tooLong } }` |

  A contact form's markup keeps the signup shell and ids
  (`nessie_embed_signup`, `#nessie-responses` and its two response boxes) with
  `form#nessie-embedded-contact-form[data-nessie-kind="contact"]`, its submit
  `#nessie-embedded-send`; `radio` and `checkboxes` are a
  `fieldset#nessie-<TAG>` of inputs named `TAG`, a tick box one
  `input[type=checkbox][value=yes]`, and a message a `textarea`. Its
  challenge is fetched from `CONTACT_FORM_PUBLIC_PATHS.challenge`, and its
  fields are checked and posted by kind ([contact forms](contact-forms.md#the-embed-script)). It listens for
  the submit of any `form[data-nessie-form]` whose config it holds, scopes every
  lookup to that form, checks required fields and the email's shape with the
  config's words (`input.nessie_inline_error` and a `div.nessie_inline_error`
  after it, the first focused), and posts every field of the form — a managed
  challenge's own response field included — urlencoded with `fetch` to its
  action with `/post?` made `/post-json?`, `credentials: 'omit'`. Success shows
  `msg` in `#nessie-success-response` and resets the form; an error shows it in
  `#nessie-error-response` and marks the field it names; no answer shows
  `words.failed`. The button is disabled while a post is in flight. Without
  `fetch` the browser's own post goes ahead.
- **The proof of work.** When its config arrives, each form fetches its
  challenge (`NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge`, `credentials: 'omit'`,
  with the page's own `Origin`), which is how the API learns where the form is
  installed before anybody signs up; nothing waits on it and nothing is
  computed. The first focus of a field solves it — ALTCHA v2 as `altcha-lib`
  issues it: the counter whose `KDF(nonce ‖ uint32be(counter), salt, cost)`
  starts with `keyPrefix`, with WebCrypto `PBKDF2` or iterated `digest` — in up
  to four Workers built from the script's own source, or on the page when the
  page allows none. A challenge fetched on load that failed or expires within
  the minute is fetched again. The submit waits up to thirty seconds for the
  solution and posts it as `altcha` (`{ challenge, solution }` as JSON in
  base64); with none it posts without, under the server's no-script limits. A
  challenge is good for one post: after any answer but success the next one is
  fetched and solved at once.
