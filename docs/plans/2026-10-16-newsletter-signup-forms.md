# Newsletter signup forms

Clients › Newsletter › Signup forms: a Mailchimp-style embedded signup form a
team pastes into any website, a hosted link it can share from an app or a
message, a brief a coding assistant can follow to wire the same thing by hand,
and the people who came in through them — confirmed by email, then added to
a contact list. This is the plan and the brief for the three tranches that
build it; the standing rules go into `docs/standards/newsletter.md` →
"Signup forms" when the work lands.

## Decisions

- **Double opt-in, always.** Every signup sends one confirmation email; the
  person is on the list only after pressing the link in it. There is no
  single opt-in switch: the confirmation is what makes an address the
  person's own, and Nessie's lists are sent to under GDPR.
- **The people are the CRM's, so a signup is staged, as an import row is.**
  A `NewsletterSignup` holds what was typed until a person of the team writes
  the CRM record; from then on it names that record by reference and its
  values are cleared. DeepCRM takes a write only under a signed-in person's
  UOA delegation (`createDeepCrmHumanCall`), so no worker and no public
  request can add a subscriber. Confirmed signups wait as `confirmed`, and the
  admin writes them (`POST …/forms/settle`) as the person looking, the moment
  somebody who may add contacts opens the Signup forms or a form's Signups
  tab. The screen says what it is doing and what is waiting.
- **Mailchimp parity in behaviour and shape, Nessie's names.** The snippet is
  the same shape as Mailchimp's generated embed (shell, form, field groups,
  required indicator, responses, honeypot, submit, one script plus an inline
  config), answers the same `{ result, msg }` on its JSON endpoint, offers
  JSONP for the sites that used `post-json?c=?`, and is drawn with Nessie's
  ids and classes (`nessie_embed_signup`, `nessie-field-group`, …) so a
  site's Mailchimp CSS moves over with a search-and-replace.
- **One renderer for the form.** `renderNewsletterSignupMarkup` in
  `@nessie/schemas` draws the form's HTML and CSS; the admin's preview, the
  copied embed code, the hosted page and the docs all read it. Nothing draws
  the form twice.
- **Fixed words live in `NEWSLETTER_SIGNUP_WORDS`** (`@nessie/schemas`), per
  `UiLanguage`, because they are shown by code with no session and no admin
  catalogue: the embed script, the public routes, the worker's email and the
  hosted pages.

## Data

`api/prisma/schema.prisma`, migration `20261016120000_newsletter_signup_forms`
— both already in this branch:

- `NewsletterSignupForm`: the team's, names a list (`SetNull` when the list
  goes), a sender mailbox (`SetNull`), a language, the title, description and
  button, a style (`classic | horizontal | unstyled`), `fields` JSON
  (`NewsletterSignupFieldSchema[]`), a success message and a redirect.
- `NewsletterSignup`: one row per `(formId, email)`; `state` is
  `pending | confirmed | added | blocked | expired`; `values` JSON until added;
  `authorityId` + `providerRecordId` once added; `blockedCode` while blocked;
  `claimedAt`, `confirmationSentAt`, `confirmationCount` for the email.

## Contract

`packages/schemas/src/newsletter-signup.ts` and `newsletter-signup-words.ts`,
already in this branch. Read them before anything else; they are the
interface between every tranche. Highlights:

- `NewsletterSignupFormSchema` (admin view) carries `counts`, `blocked`
  (`noList | noSender` → the public routes refuse) and `sender`.
- `NewsletterSignupFormPublicSchema` is the form as the world sees it: no
  `propertyKey`, `accepting`.
- `NewsletterSubscribeResultSchema` `{ result, msg, field }` is the JSON and
  JSONP answer.
- `NEWSLETTER_SIGNUP_PUBLIC_PATHS` names every public address; the hosted
  pages are the admin's (`page`, `sentPage`, `confirmedPage`, `invalidPage`),
  the rest the API's.
- `newsletterSignupHoneypotName(formId)` is the honeypot input's name.

## The snippet (what the renderer draws, what the script expects)

```html
<div id="nessie_embed_shell">
<style>/* classic or horizontal styles, scoped under #nessie_embed_signup; absent for unstyled */</style>
<div id="nessie_embed_signup" class="nessie-signup nessie-signup--classic" lang="en-GB">
<form action="{api}/api/newsletter/subscribe/post?f={id}" method="post" id="nessie-embedded-subscribe-form"
      name="nessie-embedded-subscribe-form" class="validate" data-nessie-form="{id}" target="_self" novalidate>
<div id="nessie_embed_signup_scroll">
<h2 class="nessie-title">{title}</h2>
<p class="nessie-description">{description}</p>                       <!-- only when set -->
<div class="indicates-required"><span class="asterisk">*</span> {words.indicatesRequired}</div>
<div class="nessie-field-group" data-nessie-field="EMAIL">
  <label for="nessie-EMAIL">{label} <span class="asterisk">*</span></label>
  <input type="email" name="EMAIL" class="required email" id="nessie-EMAIL" required value="" autocomplete="email">
  <small class="nessie-help">{help}</small>                           <!-- only when set -->
</div>
<!-- text:   <input type="text" name="FNAME" class="text" id="nessie-FNAME" value="">          (+ class required) -->
<!-- phone:  <input type="tel"  name="PHONE" class="phone" id="nessie-PHONE" value="">        -->
<!-- choice: <select name="TOPIC" class="select" id="nessie-TOPIC"><option value=""></option><option value="…">…</option></select> -->
<div id="nessie-responses" class="clear">
  <div class="response" id="nessie-error-response" style="display:none" role="alert"></div>
  <div class="response" id="nessie-success-response" style="display:none" role="status"></div>
</div>
<div aria-hidden="true" style="position:absolute;left:-5000px;">
  <input type="text" name="b_{idhex}" tabindex="-1" value="" autocomplete="off">
</div>
<div class="clear nessie-actions"><input type="submit" name="subscribe" id="nessie-embedded-subscribe" class="button" value="{button}"></div>
</div>
</form>
</div>
<script src="{api}/api/newsletter/embed.js" async></script>
<script>(window.nessieSignup=window.nessieSignup||[]).push({"id":"{id}","fields":[{"tag":"EMAIL","kind":"email","required":true,"label":"Email address"}],"words":{"required":"…","email":"…","failed":"…"}});</script>
</div>
```

Rules the three tranches share:

- The script finds its forms by `form[data-nessie-form="{id}"]` and scopes
  every lookup to the form element. Ids are for CSS and labels; two forms on
  one page must both work.
- Inline field errors: `input.nessie_inline_error` on the input and a
  `<div class="nessie_inline_error">` right after it (Mailchimp's
  `mce_inline_error`, renamed). Whole-form errors go to
  `#nessie-error-response` (`display:block`), success to
  `#nessie-success-response`, and the form is reset on success.
- The honeypot must be posted empty. A filled honeypot is answered as
  success and nothing is stored.
- The hosted page is the admin's own website with the snippet in it: it
  renders the markup without the script tags and loads `embed.js` itself.

## Tranche A — server (Opus, worktree `.worktrees/nsf-server`, branch `claude/nsf-server`)

Owns `@nessie/team-admin` functions, API routes (signed-in and public), rate
limits, the settle, audit and the API tests. Reads `docs/standards/newsletter.md`,
`docs/standards/comms-contact-lists.md`, `api/src/routes/comms/newsletter*.ts`,
`api/src/routes/newsletter-public.ts`, `api/src/services/comms/customer-import/`
(`execution.ts` is the model: `findByIdentity`, `createRecord`, `joinList`)
and `packages/team-admin/src/newsletter-*.ts` first.

Signed-in routes, under `NEWSLETTER_ROOT` (`/api/comms/newsletter`), through
`createNewsletterRouteContext` so the scope, the mutator gate and `fail` are
the ones every newsletter route has:

| Route | Does |
| --- | --- |
| `GET /forms` | `{ forms }`, every form of the selected team with `counts`, `sender`, `blocked` |
| `POST /forms` | `NewsletterSignupFormCreateSchema`; fills title, button and the one EMAIL field (mapped to the CRM's email identity property) from `NEWSLETTER_SIGNUP_WORDS[language]`; the sender is the team's last campaign's mailbox when the caller may send from it; 201 the form; `NEWSLETTER_FORM_LIMIT` at 50 |
| `GET /forms/properties` | `{ properties }`: the CRM's writable properties a form may ask for, as the caller reads them (`NewsletterSignupPropertySchema`; from the import provider's `properties()`, narrowed to text, personal_name, email, phone, enum) |
| `GET /forms/:id` · `PATCH /forms/:id` · `DELETE /forms/:id` (`{ delete: true }`) | `NewsletterSignupFormUpdateSchema`; `fields` is checked against `properties()` as the caller — every `propertyKey` must exist, be writable and match the field's kind (`newsletterSignupFieldKindFor`), else `NEWSLETTER_FORM_FIELD_INVALID` with the tags; `senderConnectionId` through `requireNewsletterSender`; `listId` must be the team's (`NEWSLETTER_LIST_NOT_FOUND`) |
| `GET /forms/:id/signups` | `NewsletterSignupQuerySchema` → `NewsletterSignupPageSchema`, newest first, `q` over email and name, cursor paging as the recipients route pages |
| `POST /forms/:id/signups/:signupId/resend` (`{}`) | A pending signup's confirmation email again: `confirmationCount + 1`, enqueue the confirmation job; `NEWSLETTER_SIGNUP_NOT_PENDING` otherwise |
| `DELETE /forms/:id/signups/:signupId` (`{ delete: true }`) | Removes the row; the CRM is not touched |
| `POST /forms/settle` | `NewsletterSignupSettleRequestSchema` → `NewsletterSignupSettleResultSchema`; see below |

Settle, as the person asking, one batch of `settleBatch` confirmed signups
(oldest first, the named form's or the team's), each in its own transaction:

1. The form must still name a list, else the row is `blocked` / `noList`.
2. Resolve the import provider for the team's authority as the caller
   (`createDeepCrmImportProvider` / `createHubSpotImportProvider`, as the
   import does). A CRM that cannot be reached answers `CRM_UNAVAILABLE` and
   leaves every remaining row `confirmed`.
3. `findByIdentity({ email })` → an existing record is used as it is, nothing
   of theirs overwritten; else `createRecord({ values, idempotencyKey: signup.id })`
   with the values converted by field: `personal_name` fields joined in field
   order, `choice` as the option's value, others trimmed. The CRM's
   `approval_required` / `denied` / a validation refusal make the row
   `blocked` with the matching `blockedCode`; it is listed, not retried.
4. `addContactListMembers` with the caller as `userId`; row → `added`,
   `addedAt`, `addedByUserId`, `authorityId`, `providerRecordId`, `values = null`.
5. Audit `comms.newsletter.signup_added` (value-free), as the import audits.

Who may settle is who may add contacts through an import: reuse that gate
exactly, and answer its refusal so the admin can say "someone who can add
contacts needs to open this page".

Public routes (`config: { public: true }`, in a scope of their own like the
unsubscribe routes, with form-urlencoded and JSON body parsers of their own,
16 KB limit), all in `api/src/routes/newsletter-public.ts` or a sibling it
registers:

| Route | Does |
| --- | --- |
| `GET /api/newsletter/forms/:id/public` | `NewsletterSignupFormPublicSchema`; `404` for a form that is not there; `accepting: false` when `blocked`; `cache-control: no-store`; CORS `*` |
| `POST /api/newsletter/subscribe/post-json?f=` | JSON or form body → `NewsletterSubscribeResultSchema`, always `200`; CORS `*` with preflight (`OPTIONS`), `Access-Control-Allow-Headers: content-type` |
| `GET /api/newsletter/subscribe/post-json?f=&c=<callback>&EMAIL=…` | The same, answered as JSONP (`application/javascript`, callback name limited to `[A-Za-z_$][\w$]{0,63}`) |
| `POST /api/newsletter/subscribe/post?f=` | A plain form post: `303` to the admin's `sentPage` with `?email=` on success, to `page` with `?error=<code>&field=<tag>` on a refusal |
| `GET /api/newsletter/subscribe/confirm/:token` | Confirms (below) and `302`s to the form's `redirectUrl` or the admin's `confirmedPage`; `invalidPage` for a token that names nobody or an expired row. `HEAD` redirects and confirms nothing, as the click route counts nothing on `HEAD` |

A submit, in order: the form exists and is not `blocked`
(`NEWSLETTER_FORM_NOT_ACCEPTING` → `words.errors.notAccepting`); the honeypot
is empty (else answer success, store nothing); rate limits (below; →
`words.errors.tooMany`); `EMAIL` normalises with `normalizeOutboundAddress`
(→ `words.errors.email`, `field: 'EMAIL'`); every required field has a value
and every value fits `fieldValueCharacters` (→ `words.errors.required`,
`field`); a `choice` value is one of its options; unknown tags are ignored.
Then by the `(formId, email)` row: none → create `pending`, enqueue the
confirmation; `pending` or `expired` → update values, re-enqueue (one
confirmation per address per five minutes, else `tooMany`); `confirmed`,
`added` or `blocked` → success with `words.alreadySubscribed`. An address on
the team's `bounced` skip list is refused as `words.errors.email`. An
`unsubscribed` address may sign up; confirming lifts its `unsubscribed` rows
for the form's list and for `all`, as *Subscribe again* does. `source` is
`hosted` when the request's `Origin`/`Referer` is the admin origin, else
`embed`; `pageOrigin` is that origin's host when present.

Confirm: the token is `issue('signup', id)` in `newsletter-tokens.ts`
(a third `TokenKind`). A `pending` row becomes `confirmed` with
`confirmedAt`; `confirmed`/`added`/`blocked` redirect to the confirmed page
unchanged; `expired` or nobody → invalid page.

Rate limits through `services/rate-limit.ts`: 20 submits a minute per IP, 600
an hour per form, one confirmation email per address per five minutes.

Tests (`api/test/newsletter-signup-*.test.ts`, added to the `test:newsletter`
script's glob by name): the routes over a stub CRM like the newsletter route
tests use (`NewsletterRouteOptions.resolveProvider`), the settle's four
outcomes, a filled honeypot, each refusal and its words, JSONP, the plain
post's redirects, the confirm's states and `HEAD`, the skip-list cases, the
rate limits, and that a form of another team is `404`. Database suites use
the shared discipline (`docs/standards/testing.md`).

Docs: a "Signup forms" chapter in `docs/standards/newsletter.md` covering
the words, the routes, the settle and the public addresses table, and
`NEWSLETTER_PUBLIC_PATHS`'s table extended with the new addresses.

## Tranche B — confirmation email, worker and embed script (Opus, worktree `.worktrees/nsf-worker-embed`, branch `claude/nsf-worker-embed`)

Owns the confirmation email, its worker job, the expiry sweep, the embed
script and its tests. Reads `worker/src/control/newsletter/` (`register.ts`,
`send-batch.ts`, `sender.ts`, `sweep.ts`), `api/src/services/comms/newsletter/test-send.ts`
(`createNewsletterMailboxDeliver`, how a mailbox refusal is classified) and
`packages/team-admin/src/newsletter-send.ts` (`newsletterOrigins`) first.

- **Job** `newsletter.signup-confirmation` (`NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC`,
  `NewsletterSignupConfirmationJobSchema { signupId, count }` in
  `@nessie/schemas`, key `newsletter-signup-confirm:<signupId>:<count>`).
  It loads the signup and its form; a row that is no longer `pending`, or a
  `count` behind the row's, sends nothing. It renders the email with
  `renderNewsletterSignupConfirmationEmail` (`@nessie/schemas`, HTML and
  text; the words from `NEWSLETTER_SIGNUP_WORDS[form.language].email`, the
  team's name, the form's title, the confirm link on the API origin, the
  team's postal address from `NewsletterSettings` as the newsletter footer
  carries it) and hands it to the form's mailbox the way a test send does.
  A mail server's "not now", a connection that fails or a mailbox that needs a
  person retry with `QueueRetryAfterError` (one minute, doubling, up to six
  hours, for at most a day); an accepted message sets `confirmationSentAt`;
  the `claimedAt` claim guards two workers. No open pixel, no counted links,
  no `List-Unsubscribe`: it is one transactional email.
- **Sweep**: in `sweep.ts`'s pass (or a sibling it calls), `pending` rows
  older than `confirmationDays` become `expired`; `expired` rows older than
  ninety days are deleted.
- **`embed.js`**: served at `GET /api/newsletter/embed.js` (public, `application/javascript`,
  `cache-control: public, max-age=3600`), one dependency-free file under
  `api/src/newsletter-embed/embed.js` (or built from a `.ts` source if the
  build can carry it — plain JS checked in is fine). It processes the
  `window.nessieSignup` queue and replaces its `push`, finds forms by
  `data-nessie-form`, validates on submit (required, email shape) with the
  config's words, posts `FormData` as form-urlencoded with `fetch` to the
  action with `/post?` → `/post-json?`, `credentials: 'omit'`, shows the
  answer in the response divs (success resets the form; `field` puts an
  inline error on that input), falls back to the plain post where `fetch`
  is missing, and disables the button while a submit is in flight. Under
  6 KB. Tests with `jsdom` (an admin devDependency; a worker or api test may
  add it as a devDependency of its own package) covering: validation words,
  a successful post and the reset, a field error, a network failure, two
  forms on one page, and the queue processed when the script loads after the
  config.
- Tests for the job (`worker/test/db/newsletter-signup-confirmation.test.ts`
  over the shared fixture pattern in `newsletter-fixture.ts`): sends once,
  skips a non-pending row, retries on a mailbox refusal, honours `count`.

## Tranche C — admin UI, hosted pages, renderer (the orchestrator, this branch)

- `renderNewsletterSignupMarkup`, `newsletterSignupEmbedConfig`,
  `renderNewsletterSignupEmbedCode`, `renderNewsletterSignupAssistantBrief`
  in `packages/schemas/src/newsletter-signup-render.ts`, with tests.
- Clients menu: a fourth Newsletter row, **Signup forms**
  (`/comms/newsletter?tab=forms`); the home's fourth tab; the form page
  `/comms/newsletter/forms/:formId` with tabs Form · Add to your site ·
  Signups; the contact list page's "Signup form" door; the help rail.
- Hosted pages under `/newsletter/subscribe/:formId(/sent|/confirmed|/invalid)`,
  outside the shell.
- Fixture `admin/e2e/newsletter-signup/` and screenshots at 1280 and 390.
- Translations in all seven locales.

## Verification

- `pnpm --filter @nessie/schemas test`, `typecheck`.
- `DATABASE_URL=… pnpm exec turbo run test:newsletter --filter=@nessie/api --filter=@nessie/worker`.
- `pnpm --filter @nessie/admin test:e2e:newsletter-signup`.
- Root `pnpm lint` (translations, navigation surfaces, migrations).

## Revision 2 — marketing consent, and who writes the CRM

Decided the same afternoon, after the first tranches began. Where this
section contradicts the sections above, this section wins.

### Decisions

- **Consent is a state of the person, held in the CRM, with three values.**
  `not_confirmed` — never confirmed: the default for imported people and for
  somebody who signed up and has not pressed the link yet. `confirmed` — they
  pressed the link in the confirmation email, or a colleague recorded consent
  they hold, with a reason. `declined` — they unsubscribed from every
  newsletter or asked not to be written to. In DeepCRM it is three system
  attributes on the person object type (`marketing_consent`,
  `marketing_consent_at`, `marketing_consent_source`), and `declined` is also
  a suppression entry (kind `email`, channel `email`, reason `objection`,
  sub-reason `opt_out`), so DeepCRM's do-not-contact authority holds it for
  every product that asks. In HubSpot it is three contact properties Nessie
  defines on first use (`nessie_marketing_consent`, `nessie_marketing_consent_at`,
  `nessie_marketing_consent_source`).
- **Nessie writes consent on the data subject's own act, at once, from the
  worker.** Signing up, confirming, unsubscribing and subscribing again are
  the person's own acts, not a colleague's, so they are not deferred to the
  next colleague who opens a page. The "settle as the person who opens the
  page" step of revision 1 is withdrawn: `POST …/forms/settle`,
  `NewsletterSignupSettle*` and the admin's `SettleNotice` go.
- **DeepCRM takes a subject-attested call for this and nothing else.** Nessie
  presents its app key and an `X-Nessie-Context` with `actor: "subject"`, the
  UOA `org` and `team` ids, `tool`, `args_sha256` and `requestId`, and no UOA
  delegation. DeepCRM accepts it only for the tools the app's registry entry
  allowlists (`subjectTools`), only for a tenant that already exists, and
  audits it as actor `system` / `subject:<app>` with `on_behalf_of` null. For
  HubSpot the worker uses the team's sync token, as the HubSpot sync already
  does.
- **A colleague may read and set consent on a record page, as themselves.**
  Setting `confirmed` needs a reason (where the consent came from). An agent
  may set `declined` only — a customer asked it to stop — never `confirmed`.
- **The audience skips `declined`** (a new skipped reason beside the five),
  read from the record as the sender reads it. `not_confirmed` people still
  receive, as imported lists always have; the state is evidence, not a gate.
- **The signup row's states stay.** `confirmed` now lasts until the worker's
  write lands, seconds in the normal case. `blocked` gains the code
  `unavailable`: the CRM would not answer for a day.

### DeepCRM — Tranche D (Opus, repository `deepcrm.live`, worktree `.worktrees/marketing-consent`, branch `task/marketing-consent`)

Attributes, added to the `person` object type of `docs/spec/templates/standard_crm.json`
(and to every other template that defines a person-kind type, if any):

| Slug | Type | Notes |
| --- | --- | --- |
| `marketing_consent` | `select` of `not_confirmed` (Not confirmed), `confirmed` (Confirmed), `declined` (Declined) | `is_system`, `is_indexed`, default `not_confirmed`, sensitivity `internal` |
| `marketing_consent_at` | `datetime` | `is_system` |
| `marketing_consent_source` | `select` of `signup_form`, `unsubscribe`, `resubscribe`, `import`, `manual` | `is_system` |

Existing tenants: `crm_consent_set` and `crm_consent_get` ensure the three
attributes exist on the resolved object type before acting (defined in the
same transaction, one schema-version bump, one audit), so no migration is
needed and `applyTemplateBatch` adds them on a re-apply too.

Tools (`packages/schemas/src/tools-consent.ts`, `api/src/mcp/tools/consent.ts`,
service in `api/src/services/consent.ts`):

```
crm_consent_set
  in:  { email: string ≤320, state: 'not_confirmed'|'confirmed'|'declined',
         source: 'signup_form'|'unsubscribe'|'resubscribe'|'import'|'manual',
         at?: IsoDateTime (default now), object_type?: Slug,
         create?: { data?: object }, reason?: string, idempotency_key?: string }
  out: { record_id: string|null, created: boolean, state, previous_state: state|null,
         at: IsoDateTime, suppressed: boolean }
crm_consent_get
  in:  { email: string, object_type?: Slug }
  out: { record_id: string|null, state: state|null, at: IsoDateTime|null,
         source: source|null, suppressed: boolean }
```

- `object_type` defaults to the tenant's one person-kind type: the type whose
  primary attribute is a `personal_name` and that has a unique `email`
  attribute. Two such types → `VALIDATION_FAILED` naming them.
- The email is normalised by the `email` attribute's normaliser and matched
  through the unique-key path `assertRecord` uses. No match: when `create` is
  given, create the record from `create.data` with the email and the consent
  attributes set; else answer `record_id: null` and write nothing. One match:
  write the consent attributes when `state` differs or `at` is newer than the
  stored `marketing_consent_at`. A multi-value collision → `DUPLICATE_FOUND`.
- `declined` upserts the suppression entry (`email`/`email`/`objection`/`opt_out`,
  `sourceRecordId`); any other state removes that email's suppression entries
  whose reason is `objection` and sub-reason `opt_out` — never `erasure`,
  `complaint` or `bounce`.
- Record changes and audit in the one transaction, as every mutator.
- Who may: a **subject** actor — allowed; the registry allowlist is the gate,
  and record visibility is bypassed because consent is the subject's own fact.
  A **human** — `record.edit` (and `record.create` when creating) under the
  usual policy and visibility; `confirmed` needs `reason`. An **agent** —
  `state: 'declined'` only; anything else `POLICY_DENIED`.

Subject attestation (`packages/mcp-inbound`, `api/src/plugins/mcp-http.ts`,
`api/src/services/context.ts`, `tenancy.ts`):

- Context claims: `actor: 'agent' | 'human' | 'subject'`. For `subject`: no
  `sub`, no `delegation_jti`; `org` (UOA org id) and `team` (UOA team id)
  required; `tool` and `args_sha256` required (the binding has no delegation
  to lean on); `requestId` as ever.
- `authenticate`: a valid app key, no delegation header, a context with
  `actor: 'subject'`, and the tool named in the app's `subjectTools` (new
  registry field, default `[]`) → a subject principal. A delegation present
  beside a subject context → `ambiguous_context`. Audit reasons
  `subject_not_allowed` and `subject_tool_mismatch`.
- Principal / ActorContext: `onBehalfOf` becomes nullable; the subject's
  actor is `{ type: 'system', id: 'subject:<app>' }`, `role` null. No
  sentinel ids anywhere.
- Tenant: an existing tenant only, by the context's `org` and `team`
  (`TENANT_NOT_FOUND`); a subject call never provisions.
- The per-request server exposes to a subject principal only the tool its
  context names; every other tool answers `POLICY_DENIED`. The replay
  seen-set applies to `crm_consent_set`.
- Docs: `auth-and-tenancy.md` §1 and §2, `spec/nessie-integration.md` (a
  section "Consent on the data subject's own act"), `spec/contracts.md`,
  `mcp-surface.md` (regenerated), `schema-engine.md` (the attributes), and a
  plan file `docs/plans/09-marketing-consent.md` with an Acceptance block.
- Tests: authenticate (subject happy path; missing allowlist; tool mismatch;
  delegation beside a subject context; tenant missing), the consent service
  (create, match, every transition, the suppression written and lifted, the
  attributes ensured on an old tenant), the tool contract, agent refused
  `confirmed`, human refused `confirmed` without a reason.

### Nessie — what changes in the tranches above

**Schemas (orchestrator):** `NEWSLETTER_CONSENT_STATES`, `NewsletterConsentSchema`
`{ state, at, source }`, `NewsletterConsentUpdateSchema { state, reason? }`,
`NewsletterRecordStandingSchema.consent: NewsletterConsent | null`,
`NewsletterSkippedSchema.declined`, `NewsletterSignupBlock` + `unavailable`,
the worker job `NEWSLETTER_CONSENT_WRITE_TOPIC` = `newsletter.consent-write`
with `NewsletterConsentWriteJobSchema { teamId, email, state, source, at,
signupId?, formId? }`; `NewsletterSignupSettle*` removed.

**Tranche A amends:** no settle. Intake creates the pending row and enqueues a
consent-write job (`state: 'not_confirmed'`, `source: 'signup_form'`,
`signupId`, `formId`); confirm sets the row `confirmed` and enqueues
(`confirmed`, `signup_form`, `signupId`); the public unsubscribe with
`scope: 'all'` enqueues (`declined`, `unsubscribe`); resubscribe enqueues
(`confirmed`, `resubscribe`). `GET …/newsletter/records/:recordId` adds
`consent`, read from the record as the person (DeepCRM `crm_consent_get`
under their delegation; HubSpot the three properties); `PUT
…/newsletter/records/:recordId/consent` writes as the person (`crm_consent_set`
/ the properties), `reason` required for `confirmed`. The audience skips
`declined` and counts it. `packages/runtime` `deepcrm-mcp-identity.ts` gains
`subjectToolCallHeaders({ org, team, tool, args, requestId })` signing
`actor: 'subject'` — owned by A, consumed by B.

**Tranche B amends:** the worker job `newsletter.consent-write`
(`worker/src/control/newsletter/consent-write.ts`): resolve the team's
`CommsCrmAuthority`; DeepCRM → a subject call to `crm_consent_set` with
`create.data` built from the signup's values by each field's `propertyKey`
(a `personal_name` from the name fields joined in field order; the email
attribute from `EMAIL`) when `signupId` is given and the state is not
`declined`; HubSpot → the sync token: search the contact by email, create
when missing, ensure the three properties exist, set them. Then: for a
`not_confirmed` signup write, record `authorityId`/`providerRecordId` on the
row (state stays `pending`); for a `confirmed` signup write, add the list
member and set the row `added`; a refusal (`APPROVAL_REQUIRED`,
`POLICY_DENIED`, `VALIDATION_FAILED`, `DUPLICATE_FOUND`) sets `blocked` with
the matching code; a CRM that does not answer retries with doubling delay up
to six hours for a day, then `blocked: 'unavailable'`. Jobs without a
`signupId` (unsubscribe, resubscribe) write consent and nothing else.

**Orchestrator (UI):** `SettleNotice` goes; the signups table says
"Confirmed — being added" for `confirmed`; the record page's newsletter block
shows consent (the state, when, and where it came from) with "Mark as
declined" / "Mark as not confirmed" / "Record consent…" (asks for the reason)
for a colleague; the campaign report's left-out reasons gain `declined`.
