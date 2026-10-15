# Add contacts: what each source's API offers

Research for [Add contacts](../client-import.md),
done 2026-10-13 from the vendors' published documentation. No account was
signed in to: every fact below is from a document, and the ones marked
**unverified** have not been seen in a live response. The live connections
(registering apps, signing in, checking a real response) are the next
session's work; the checklist is at the end.

## LinkedIn

There are two ways in, and only one of them is open to everybody.

### The export file (everyone)

*Settings & Privacy › Data privacy › Get a copy of your data*, with
**Connections** ticked, emails the member a ZIP holding `Connections.csv`.
The file starts with a short *Notes* preamble before the header row, so the
header is not on line 1. Its columns are `First Name`, `Last Name`, `URL`,
`Email Address`, `Company`, `Position`, `Connected On`. `Email Address` is
filled only for connections who allow it, so most rows have none.

Download page: `https://www.linkedin.com/mypreferences/d/download-my-data`.

### The Member Data Portability API (EEA and Switzerland)

LinkedIn opened this under the EU Digital Markets Act. A third-party app
may read a member's own data, with that member's consent.

- **Who may consent:** members whose LinkedIn profile location is in the
  EU/EEA or Switzerland. LinkedIn's help centre names Switzerland; the
  developer page says "European Economic Area". Others get an error on
  LinkedIn's consent screen.
- **What our app needs first:** a LinkedIn developer app tied to a company
  Page, the Page association verified by its super admin, and LinkedIn's
  approval of the **Member Data Portability API (3rd Party)** product. The
  request form asks for a business email, the organisation's legal name,
  registered address, website and privacy policy. Approval is LinkedIn's
  review, not instant.
- **Consent (3-legged OAuth):**
  `GET https://www.linkedin.com/oauth/v2/authorization` with
  `response_type=code`, `client_id`, `redirect_uri` (must match a registered
  absolute HTTPS URL exactly; query parameters are ignored, no `#`), `state`
  and `scope=r_dma_portability_3rd_party`. A refusal comes back to the
  redirect with `error=user_cancelled_login` or `user_cancelled_authorize`.
- **Token:** `POST https://www.linkedin.com/oauth/v2/accessToken`,
  `application/x-www-form-urlencoded`, with `grant_type=authorization_code`,
  `code`, `client_id`, `client_secret`, `redirect_uri`. The answer carries
  `access_token` and `expires_in` (60 days). The code lives 30 minutes.
  Refresh tokens exist only for selected partners.
- **Connections:**
  `GET https://api.linkedin.com/rest/memberSnapshotData?q=criteria&domain=CONNECTIONS`
  with `Authorization: Bearer <token>` and `Linkedin-Version: 202312` (the
  only version this endpoint accepts; another answers `426`). The answer is
  `{ paging: { start, count, links[], total }, elements: [{ snapshotDomain,
  snapshotData: [...] }] }`, always one element. `start` is the page number.
  Follow the `next` link until there is none or LinkedIn answers "No data
  found for this memberId"; `total` is not reliable.
- **What a connection holds:** "Name, position, company, and connection
  date of 1st degree connections". **Unverified:** the keys of one record.
  The documented `PROFILE` sample uses the export file's own column names
  (`First Name`, `Last Name`), so the code reads a connection by the export
  file's headers and treats any other key as an extra column.

LinkedIn's older Connections API (`/v2/connections`, `r_1st_connections`)
is for approved partners only and is not an option.

Nessie keeps no LinkedIn connection: the token is used once, to read the
connections into the import, and is then deleted.

## Mailchimp

- **Sign-in (OAuth 2):**
  `https://login.mailchimp.com/oauth2/authorize?response_type=code&client_id=…&redirect_uri=…`.
  An app is registered in the Mailchimp account under *Registered apps*
  (`/account/oauth2/`); the secret is shown once.
- **Token:** `POST https://login.mailchimp.com/oauth2/token`, form-encoded,
  with `grant_type=authorization_code`, `client_id`, `client_secret`,
  `redirect_uri`, `code`. Access tokens **do not expire** and there is no
  refresh token; one stops working when the person revokes the app or
  leaves the account.
- **Which server:** `GET https://login.mailchimp.com/oauth2/metadata` with
  `Authorization: OAuth <token>` answers the account's data centre. The
  guide reads `dc` from it. **Unverified:** the neighbouring fields
  (`accountname`, `login.email`, `api_endpoint`); the code needs only `dc`
  and treats the rest as optional.
- **Calls:** `https://<dc>.api.mailchimp.com/3.0/…` with
  `Authorization: Bearer <token>`.
- **Audiences:** `GET /lists?count=…&offset=…&fields=lists.id,lists.name,lists.stats.member_count,total_items`.
- **Columns:** `GET /lists/{id}/merge-fields` names an audience's fields.
  `FNAME`, `LNAME`, `ADDRESS` and `PHONE` exist by default, but an audience
  may rename or remove them and add its own, so the tags are not assumed.
- **Members:** `GET /lists/{id}/members?count=1000&offset=…`; `count` is at
  most 1000. A member has `email_address`, `status` (`subscribed`,
  `unsubscribed`, `cleaned`, `pending`, `transactional`, `archived`) and
  `merge_fields`, a map keyed by merge tag. `total_items` is the full count.
- **Limits:** 10 simultaneous connections per user and a 120-second
  timeout per call; over the limit answers `429`.
- **Errors:** `{ type, title, status, detail, instance }`. `401` is "API Key
  Invalid"; `403` is "Forbidden" or "User Disabled".

An API key would also work (HTTP Basic, any user name, the key as the
password), but it cannot be limited to reading, so the sign-in is used.
As with LinkedIn, the token is kept only while the import reads the
audience.

## HubSpot

Nessie already talks to HubSpot for a team that keeps its records there or
syncs with it; the import reads through that connection and adds no new
sign-in.

- **Lists:** `POST /crm/v3/lists/search` with `objectTypeId: "0-1"`
  (contacts), optionally `query`, `processingTypes`, `count`, `offset`. Each
  list has `listId`, `name`, `processingType`, and
  `additionalProperties.hs_list_size`. Scope `crm.lists.read`.
- **A list's members:** `GET /crm/v3/lists/{listId}/memberships` returns
  record ids ordered by `recordId`, paged with `after`. **Unverified:** the
  page-size ceiling (250 in earlier documentation).
- **Contacts:** `GET /crm/v3/objects/contacts?limit=100&after=…&properties=…`
  pages every contact, 100 at a time, through `paging.next.after`;
  `POST /crm/v3/objects/contacts/batch/read` reads up to 100 by id. The
  standard properties are `firstname`, `lastname`, `email`, `phone`,
  `mobilephone`, `company`, `jobtitle`. Scope `crm.objects.contacts.read`.

HubSpot now also documents date-versioned paths (`/crm/lists/2026-09/…`),
which the Clients CRM provider calls for records. The `/crm/v3/…` ones remain
and are what the HubSpot sync calls; the import source reads through the
sync's connection and uses the same.

## Next session: connecting for real

1. **Mailchimp:** register an OAuth app, set the redirect URL and the two
   instance settings, sign in with a real account, and check the metadata
   answer's fields and a members page against this note.
2. **LinkedIn:** create the developer app, verify the company Page, request
   the Member Data Portability (3rd Party) product, then, once approved,
   consent with an EEA account and check one `CONNECTIONS` record's keys.
3. **HubSpot:** with a connected team, check that the key holds
   `crm.lists.read`, and the memberships page size.
