# Where a form submission came from

A [contact form](contact-forms.md) or a [newsletter signup form](newsletter-signup-forms.md)
can record roughly where each submission or signup came from: city, region and
country, looked up from the sender's IP address. It is a setting of each form,
`recordLocation`, **off by default**. A second setting, `recordIpAddress`, also
off by default and independent of the first, keeps the address itself for thirty
days. The contract is `packages/schemas/src/public-form-location.ts`.

## What is kept

| Column | Value |
| --- | --- |
| `contact_form_submissions.ip_address`, `newsletter_signups.ip_address` | the sender's IPv4 or IPv6 address, or null |
| `contact_form_submissions.location`, `newsletter_signups.location` | `{ city, region, country }`, each a name (English, as the database writes it) or null; `country` is ISO 3166-1 alpha-2 |

- **A null location** means the form did not record it: the setting was off, and the
  address was not looked up. **All three null** means it was looked up and
  could not be told ("unknown").
- **Never coordinates, nothing finer than a city.** The
  database writes districts and even streets in brackets after about one city
  name in five ("Berlin (Bezirk Mitte)", "Seoul (Eulji-ro)"). `cityLocation`
  drops the brackets before anything is stored.
- **It is approximate.** A VPN, a mobile network or a company network moves it.
  Every screen calls it "Approximate location". Never use it to authorise,
  refuse, price or identify.
- **`recordLocation` alone never keeps the address.** It is read for the lookup
  and dropped. `recordIpAddress` alone looks nothing up.
- An address is whoever's connection it was: a household, an office and a mobile
  network each share one. Two rows with one address are not proof of one person.
- A repeated signup holds the place and the address of its latest submit.

## How it is looked up

- **The address** is Fastify's `request.ip`, which believes `X-Forwarded-For`
  only from the configured proxies ([rate limiting](../rate-limiting.md)).
  Production's Caddy replaces that header with the address it saw. No other
  header is read, so a visitor cannot choose a place.
- **The database** is DB-IP's free *IP to City Lite*
  (`api/src/services/comms/public-forms/city-database.ts`), read with
  `mmdb-lib`. Each API process holds it in memory (about 125 MB), so no
  visitor's address leaves the server.
- **It is fetched only while some form has the setting on**, from
  `download.db-ip.com` through `safeFetch`, and let go when none does. Each
  process checks every minute, takes the new month's edition when it is
  published, and keeps last month's until then. Nothing needs configuring. A
  server that cannot reach DB-IP records "unknown".
- **A lookup never waits and never fails a submit.** Until the database is
  loaded, which takes seconds after a start or after the first form is switched
  on, the place is unknown. It is not filled in later, because the address is
  not kept.

### Licence

DB-IP Lite is [CC BY 4.0](https://db-ip.com/db/download/ip-to-city-lite): free,
with no account, for commercial use too. It asks for a link to DB-IP on every
page that shows a result (`PUBLIC_FORM_LOCATION_CREDIT`), so a new screen that
shows a location shows the credit. The data is not committed or shipped in an
image. MaxMind's GeoLite2 City was not chosen: it needs an account and a licence
key, and old copies must be destroyed within 30 days. The `geoip-country` package
behind `visitor-country.ts` knows countries only.

## How long, and who sees it

- An IP address is cleared `PUBLIC_FORM_IP_ADDRESS_KEPT_DAYS` (30) after the
  submission or signup (`forgetPublicFormIpAddresses`, in the newsletter sweep);
  the row stays. Null afterwards, the same as never recorded.
- A submission's location goes with the submission: deleted by the team, or by
  the sweep after `submissionKeptDays` (365).
- A signup stays as long as its form, so the sweep clears its location
  `PUBLIC_FORM_LOCATION_KEPT_DAYS` (365) after the signup
  (`forgetNewsletterSignupLocations`). Deleting the signup or the form deletes
  it at once.
- Switching either setting off stops recording. It does not clear what is kept.
- The team reads it on the submission and the signup, in the web, iOS and
  Android apps, over the API, and through the MCP tools
  `nessie_contactform_submission_get` and `nessie_newsletter_signup_list`. Those
  reads are how a submission is exported, and they carry `location` and
  `ipAddress`.
- **Neither is written to the CRM or put in the email to the team's mailbox.**
  Both copies would outlive their days and could not be cleared with the
  submission. On a CRM record a guess would also read as the person's address.

## What a form's owner tells visitors

Nessie does not add a notice to the form. Before switching it on, the team's
own privacy notice should say that:

- an approximate location (city, region and country) is worked out from the
  visitor's IP address when they send the form;
- why the team wants it, and on what lawful basis;
- it is kept for up to a year, and the IP address is not stored with it, or, with
  `recordIpAddress` on, that the address is stored for thirty days.

## Verification

`test:contact-forms` and `test:newsletter` with `DATABASE_URL` exported
([contact forms](contact-forms.md#verification)). `contact-form-city-database.test.ts`
covers the database and `contact-form-location-db.test.ts` the setting off and
on, an unknown address, IPv6 and forged headers.
