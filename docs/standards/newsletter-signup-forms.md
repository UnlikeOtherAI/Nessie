# Newsletter signup forms

**Scope:** Double opt-in forms, subscriber alerts, consent sync, anti-abuse, install tracking, confirmation mail, ES5 embed (`packages/schemas/src/newsletter-signup.ts`, `NewsletterSignupForm`/`NewsletterSignup`, `packages/team-admin/src/newsletter-signup-*.ts`, `api/src/services/comms/public-forms/`, `api/src/newsletter-embed/embed.js`).
**Gate:** `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:newsletter` · `test:newsletter-embed --filter=@nessie/api`

Signup chapter of [newsletter.md](newsletter.md).

## New subscriber alerts

- **Home:** Clients › Newsletter › Settings › New subscriber alerts. Per member/team: off (default) | agent msg (PA default or eligible team agent) | email; cadence: immediate | daily digest | weekly digest. Stores local ref + IANA zone (default `Europe/London`).
- **Unavailable sender:** The API checks every supplied agent ID, even for email and off. Clients keep eligible senders across delivery changes and drop an unavailable sender when changing delivery or editing email alerts. A cadence edit alone must never switch an active notification to a different agent. Check all three apps by switching from an unavailable agent to email or off and back to messages. Expect the default assistant and the saved frequency. Repeat with an eligible agent and expect that agent back.
- **UOA live:** Rechecks entitlement/membership; reads email from live UOA roster by stable subject (local profile never email authority).
- **Events:** Emitted only when confirmed consent creates a **new** list membership (signup or contact form confirmation; never replay, existing member, pending contact form, import, or CRM edit). Event + source commit together; receipts + digest cursors move atomically. Pref change starts new window (strands old pending).
- **Agent delivery:** Private PA home or selected agent DM; rechecks access; `persistScheduledAgentMessage` (stable receipt ID, fixed English summary, recipient-only basis, quiet/normal push, durable outbox; no model run).
  - Due after midnight next weekday (Fri–Sun → Mon; Mon daily covers Fri–Sun; immediate weekday `00:00–07:00` due at signup). Foreground/heartbeat pre-07:00 sends quietly; else 07:00. Recovery past 07:01 defers to next weekday.
  - Isolated 15s notification sweep targets 07:00 local minute (outage across minute misses day). Unavailable agent skips receipts + Settings prompts re-pick.
- **Email delivery:** 5-min slots `01:00–<04:00` local (rechecked pre-SMTP). Daily = daily; weekly = Mon; 0 subscribers = no send. Source form's active mailbox (else active same-team by stable ID); none waits + Settings warning (checks stored credential only). Bounded batches; window keys dedupe; ambiguous SMTP = unknown (never resent).

## The forms

- `NewsletterSignupForm` (team, 1 list, 1 mailbox, 1 lang); `NewsletterSignup` (`@@unique([formId, email])`: `pending`→`confirmed`→`added`|`blocked` w/ `blockedCode`|`expired`; clears `values` once CRM record exists).
- `NEWSLETTER_SIGNUP_WORDS` (`UiLanguage`) shared by renderer, embed, public routes, worker (no session/catalog). Title/button/email label editable.

### A form

- Team members edit all forms (other team → `NEWSLETTER_FORM_NOT_FOUND`; cap `NEWSLETTER_FORM_LIMIT` = 50).
- **CRM fields:** `GET …/forms/properties` reads writable `text`/`personal_name`/`email`/`phone`/`enum` via `properties()` + `requireCustomerImportAuthority` (≤50 choices). Saves run `checkNewsletterSignupFields` (`newsletterSignupFieldKindFor`: exists, writable, kind match, unique email identity, valid options, no dupes except `personal_name` given+family joined; else `NEWSLETTER_FORM_FIELD_INVALID`).
- Inherits last campaign mailbox if usable (`newsletterLastFrom`, `requireNewsletterSender`); list must be team's (`NEWSLETTER_LIST_NOT_FOUND`). `listId: null` creates list named after form (` (2)`…) in same tx (counts toward 200 cap).
- `recordLocation` (off by default) keeps [roughly where each signup came from](public-form-location.md); the sweep clears it after 365 days. `recordIpAddress` (also off) keeps the IP address as long as the signup.
- `blocked`: `noList` | `noSender` (reconnect-needed still counts). Blocked → `accepting: false`, submits return `words.errors.notAccepting`.

### A submit

- `post-json` (JSON/form or JSONP `post-json?c=?`, callback `[A-Za-z_$][\w$]{0,63}` → `application/javascript`), plain `<form>` → `/post?`. Always `200` `NewsletterSubscribeResultSchema` (`{ result, msg, field }`; `404` only on form read).
- **Checks in order:** (1) exists & unblocked (`notAccepting`); (2) honeypot `newsletterSignupHoneypotName` (`b_<id>`) empty (else fake success, drop); (3) limits (`words.errors.tooMany`) + PoW + managed challenge (`challenge`); (4) `EMAIL` valid (`normalizeOutboundAddress`, `words.errors.email`); (5) required present, `<= fieldValueCharacters`, valid enum (`words.errors.required`; unknown tags ignored); (6) hard bounce refused (`words.errors.email`; unsub may re-signup).
- **`recordNewsletterSignup`:** none → `pending` + mail + consent; `pending` → update + resend (≤1/5m/addr); `expired` → revive same row; `confirmed`/`added`/`blocked` → `words.alreadySubscribed`. `source`: `hosted` (admin Origin/Referer) else `embed`; stores `pageOrigin`.
- Plain `post` → `303` to `sentPage?email=` (`&already=1`) or `page?error=<key>&field=<tag>`.

### Confirming

On the hosted confirmation page the form title is not a sender name. An invalid link
offers the original form by title if signups are open, without carrying the address
or token. If the form has closed, the page explains that signups have stopped.

- `GET …/subscribe/confirm/:token` (`signup` token, `newsletter-tokens.ts`): `pending`→`confirmed`, lifts own stops on list & `all` (keeps bounces), queues consent, redirects to `redirectUrl` else `confirmedPage`. Replay idempotent; expired → `invalidPage`; bad token → `404 NEWSLETTER_SIGNUP_LINK_INVALID`; `HEAD` confirms nothing.

### Consent

- CRM fact (`not_confirmed`|`confirmed`|`declined`). DeepCRM: 3 system attrs (`NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES`); `declined` also sets do-not-contact. HubSpot gets no auto consent writes.
- `newsletter.consent-write` (`enqueueNewsletterConsentWrite`, keyed team + addr hash + timestamp) uses DeepCRM subject-attested call (`actor: "subject"`, `subjectToolCallHeaders`, `createDeepCrmSubjectToolCall`).

|Act|Job|
|---|---|
|Submit creating/reviving `pending`|`not_confirmed`, `signup_form` (signup + form)|
|Pressing confirmation link|`confirmed`, `signup_form` (signup + form)|
|Unsubscribe all (`scope: 'all'`)|`declined`, `unsubscribe`|
|*Subscribe again*|`confirmed`, `resubscribe`|

Single-list unsub & pending resend queue nothing.
- Colleague: `GET …/records/:recordId` reads live `consent` (`null` if unavailable); `PUT …/records/:recordId/consent` (`NewsletterConsentUpdateSchema`) runs `crm_consent_set` as `manual` (`confirmed` requires source; audits state only). Audience skips `declined` (`skipped.declined`), still mails `not_confirmed`.

### Limits

Fixed-window, fail-open, handler-applied (`services/rate-limit.ts`) returning form words (except `newsletterChallengeIp` = `429`; all also hit `publicRouteIp`):

|Bucket|Key|Default|
|---|---|---|
|`newsletterSubscribeIp`|IP w/ PoW|20/min|
|`newsletterSubscribePlainIp`|IP w/o PoW|5/min|
|`newsletterSubscribeForm`|Form|600/hr (IP-limited doesn't spend)|
|`newsletterSignupAddress`|Address (mail only)|1/5m|
|`newsletterSignupAddressDay`|Address (mail only)|5/d|
|`newsletterChallengeIp`|IP (`429`)|60/min|

### Any site may read and post

- Form read, challenge, `post-json` (+ preflight) set `config.cors` → `Access-Control-Allow-Origin: *`, no credentials, `content-type` only (`createApiCorsOptions` over `@fastify/cors`; all other routes keep allow-list).

### Keeping the forms clean

Shared `api/src/services/comms/public-forms/` (`guardPublicFormSubmit`) + `api/src/routes/public-form-routes.ts` (reused by [contact forms](contact-forms.md)). PoW never lifts limits; generic errors (`words.errors.challenge`/`words.errors.tooMany`).

|Layer|Rule|
|---|---|
|Honeypot|`b_<id>` filled → fake success, drop|
|Limits|Table above|
|PoW|`GET /api/newsletter/forms/:id/challenge` issues ALTCHA (`altcha-lib`, `PBKDF2/SHA-256`, cost 5000, counter 5000–10000, 10m TTL, keyed from `NESSIE_AUTH_SECRET`, binds form + issue time). Refuse forged, expired, wrong form, <3s solve; spend once in `public_form_challenges` (swept by `sweepPublicFormChallenges`)|
|Plain post|No `altcha` → tighter IP limit; refused if managed challenge on|
|Managed challenge|Checks `cf-turnstile-response`/`h-captcha-response` via `safeFetch` (5s, no answer = refuse, `success` required, Turnstile `hostname` must match page). Public sites (e.g. `web/src/home/newsletter-snippet.ts` + `infrastructure/docker/web-nginx.conf` allowing `challenges.cloudflare.com`) must enable it|
|Email limits|1/5m, 5/d per address (mail-sending only)|
|Flags (no block)|`disposable` (`disposable-email-domains-js`), `fast` (3–5s), `repeated` (team form in last 24h)|

- `NewsletterSettingsSchema.challenge`: seals secret (`challengeSecretRef`; API returns `secretSet` only). New site key keeps secret; new provider needs secret (else `NEWSLETTER_CHALLENGE_NOT_CONFIGURED`); clearing drops secret + disables on all team forms. Form requires team keys (`NEWSLETTER_CHALLENGE_NOT_CONFIGURED`); public read exposes `{ provider, siteKey }`.

### Where a form is live

- Challenge + post record `Origin` (else `Referer` origin) in `installation` (first/last seen, ≤20 first-seen, ≤1/hr/known via `recordPublicFormSeen`, shared w/ contact forms; channel named after first). Failure never fails request; skips hosted, preview, opaque, prod `localhost`. Shown in Clients › Channels only when `channel` is on.

### Routes

`/api/v1/comms/newsletter`: `GET`/`POST /forms`; `GET /forms/properties`; `GET`/`PATCH`/`DELETE /forms/:id`; `GET /forms/:id/signups` (`state`, `q`, paged by signup time); `POST /forms/:id/signups/:signupId/resend` (`NEWSLETTER_SIGNUP_NOT_PENDING`); `DELETE /forms/:id/signups/:signupId` (CRM untouched); `GET /records/:recordId`; `PUT /records/:recordId/consent`. Audited by field name/state only.

## The confirmation email and the embed script

- **Confirmation (`worker/src/control/newsletter/signup-confirmation.ts`, `newsletter.signup-confirmation`):** `confirmationCount` bumped on submit/revive/resend (`NewsletterSignupConfirmationJobSchema`); skips non-`pending` or older count. `renderNewsletterSignupConfirmationEmail` (`@nessie/schemas`, `NEWSLETTER_SIGNUP_WORDS[form.language].email`, postal address, `issueNewsletterSignupToken`, HTML+text; no pixel/tracking/`List-Unsubscribe`). Uses `resolveNewsletterSender` (`senderConnectionId`, team From name).
- **Claim & retry:** Conditional `claimed_at` (5m stale takeover; skips if sent since `QueueJob.enqueuedAt`; sets `confirmation_sent_at` on accept). `classifySmtpRefusal` `notNow`/`4yz`/conn/mailbox issues (bad password flags reconnect) retry via `QueueRetryAfterError` (1m doubling, cap 6h, 1d max, then pending + log); `5yz` `RCPT` stops. Minute sweep requeues dead unsent confirmation / needed consent jobs (10m key, long budget).
- **Expiry (`signup-sweep.ts`):** `FOR UPDATE SKIP LOCKED`; `pending` idle `confirmationDays` → `expired`; `expired` idle 90d → deleted (`updated_at`, untouched by sweep).
- **Consent worker (`worker/src/control/newsletter/consent-write.ts`, `newsletter.consent-write`):** a signup goes through `crm_intake_submit` ([contact forms](contact-forms.md#after-a-submit)) with `not_confirmed`, every mapped field and the form as its source; its confirmation through `crm_consent_set` (name and email only), after the intake if that has not got through. Both subject-attested, one idempotency key per act; 2 name fields are joined. Legacy HubSpot refuses pre-credential read. The intake saves its record on `pending`; `confirmed` runs `addContactListMembers` (`@nessie/team-admin`) → `added` (drops `values`). Refusals set `blockedCode` (`approvalRequired`/`denied`/`invalid`/`duplicate`/`noList`); unreachable CRM retries 1d then `unavailable`.
- **Embed (`api/src/newsletter-embed/embed.js`):** ES5, no deps, `GET /api/newsletter/embed.js` (`application/javascript`, `max-age=3600`, `nosniff`; minified ≤8 KB to `dist` via `api/scripts/copy-static.mjs`). Drains `window.nessieSignup` & replaces `push` (idempotent).
- **Embed configs:** Signup (`renderNewsletterSignupScripts`, no `kind`: `{ id, fields, successMessage, words }`) and contact (`renderContactFormScripts` / `ContactFormEmbedConfig`: `kind: 'contact'`, `limits`, `tooLong`; markup `nessie_embed_signup`, `#nessie-responses`, `form#nessie-embedded-contact-form[data-nessie-kind="contact"]`, `#nessie-embedded-send`, `radio`/`checkboxes` in `fieldset#nessie-<TAG>`, `input[type=checkbox][value=yes]`, `textarea`; challenge `CONTACT_FORM_PUBLIC_PATHS.challenge`, [contact forms](contact-forms.md#the-embed-script)).
- **Embed submit & PoW:** Listens on `form[data-nessie-form]`; validates required/email (`input.nessie_inline_error` + `div.nessie_inline_error`), disables button, POSTs urlencoded `/post-json?` (`credentials: 'omit'`, native POST fallback without `fetch`), writes `#nessie-success-response`/`#nessie-error-response` (`words.failed`). Fetches `NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge` on load (`credentials: 'omit'`, records install); solves ALTCHA v2 (`KDF(nonce ‖ uint32be(counter), salt, cost)`, `keyPrefix`, WebCrypto `PBKDF2`/`digest`) on first focus via ≤4 Workers (or main thread); refreshes failed/<1m TTL; waits ≤30s posting base64 JSON `altcha` (else without); re-fetches/re-solves on non-success.
