# SMS Admin review: provider contract

Checked against official Twilio documentation on 2026-10-08. This is the
source ledger for the reviewed UI and implemented provider boundary. Adapter
coverage and verification are recorded in the
[production boundary](clients-sms-production-provider.md); neither ledger claims
a live purchase, legal submission or SMS send.

| UI step or setting | Verified provider behaviour | Source |
| --- | --- | --- |
| Choose country, then business | Regulatory requirements are selected by number country, number type and end-user type. The end user is the business actually using the number. | [Regulatory API workflow](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started/create-new-bundle-public-rest-apis), [End users](https://www.twilio.com/docs/phone-numbers/regulatory/api/end-users) |
| UK mobile business application | Worldwide business address allowed. Collect business name, registration authority/number, website, representative name, reachable non-CPaaS mobile and work email, classification and applicable reseller declaration. The business row does not require document uploads in the published guideline. | [UK guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/gb/regulatory) |
| Czech mobile business application | Registered business address may be worldwide. Business-register evidence, registration number, representative identity, authority and address are required. | [Czech guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/cz/regulatory) |
| German mobile business application | German address matching the accepted German business evidence is required. UK registration alone is insufficient. | [German guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/de/regulatory) |
| Dynamic form / document reuse | Regulations and document-type metadata determine required attributes and evidence. Supporting documents are metadata containers; an image is additionally required by some regulations. No documented generic file-required flag was found, so the form permits a file and provider evaluation determines acceptance. Supporting documents may be assigned to multiple bundles; that does not transfer country approval. | [Regulatory APIs](https://www.twilio.com/docs/phone-numbers/regulatory/api), [Supporting documents](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents) |
| Submission / status | Bundle creation requires a contact email for status updates. The review step confirms a business-provided address, independent of SSO identity. Bundle evaluation and provider review are separate. Status callbacks and bundle reads report provider status; an application submit button cannot approve it. | [Bundles and statuses](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles) |
| Evaluation feedback | A supporting-document result identifies its `requirement_name`; its invalid attributes belong to that document, even when a business input has the same key. Missing-document code `22216` shows the document's failure reason once; other invalid attributes retain their details. End-user results retain field-level feedback. Opening an affected draft reads the existing evaluation without evaluating or submitting again, and restores feedback only while the evidence still matches the failed submission. | [Evaluations](https://www.twilio.com/docs/phone-numbers/regulatory/api/evaluations) |
| Number selection | Search the Mobile resource with SMS capability. Inventory, regulatory eligibility and purchase are separate. No substitution of local, toll-free or alphanumeric senders. Every unfiltered read is a new random sample of about 30 numbers, so a chosen number is confirmed by asking for exactly it (`Contains=<E.164>`, `smsFindAvailableNumber`), never by finding it in a fresh listing. | [Available mobile numbers](https://www.twilio.com/docs/phone-numbers/api/availablephonenumber-mobile-resource) |
| Voice capability | The SMS inventory also preserves Twilio's independent voice flag as `true`, `false`, or unknown. An owned-number read checks the current capability again; an SMS-capable number is never presumed voice-capable. This flag alone does not enable calling or establish voice routing readiness. | [IncomingPhoneNumber resource](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource) |

| Address at acquisition | Inventory may require an address of type `any`, `local` or `foreign`. An applicable bundle does not replace a separately required Address resource; bind the validated AddressSid when provisioning. | [Mobile address requirements](https://www.twilio.com/docs/phone-numbers/api/availablephonenumber-mobile-resource), [Provision with address and bundle](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource) |
| Monthly number cost | Twilio exposes monthly phone-number prices; retaining a number incurs a recurring charge independently of messaging usage. Nessie's customer tariff is a separate commercial price, not an unmarked pass-through of the provider price. | [Phone-number Pricing API](https://www.twilio.com/docs/phone-numbers/pricing), [Managing unused resources](https://www.twilio.com/docs/usage/manage-unused-resources) |
| Messaging settings | Smart Encoding and queue validity belong to a Messaging Service. Validity is 1–36,000 seconds. Inbound routing and delivery callbacks can be service- or sender-owned. Nessie owns these routing URLs. | [Service resource](https://www.twilio.com/docs/messaging/api/service-resource), [Messaging Services](https://www.twilio.com/docs/messaging/services) |
| International sending | Twilio geo permissions are account-wide, Console-only mutations. Nessie's per-number allowed destinations are a separate product restriction and cannot override Twilio. | [SMS Geo Permissions](https://www.twilio.com/docs/messaging/guides/sms-geo-permissions) |
| Segment estimate | Encoding and concatenation affect segment count; Smart Encoding can change the result. Billing is per segment, not per conversation message. | [SMS character limits](https://www.twilio.com/docs/glossary/what-sms-character-limit) |
| Opt-out configuration | Standard opt-out handling is provider-enforced. Advanced keywords and language/country overrides are configured on a Messaging Service in Console. | [Advanced Opt-Out](https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out) |
| Foreign inbound | International and roaming delivery depends on carriers. An inbound message does not establish an outbound route or permission. | [SMS troubleshooting](https://www.twilio.com/docs/messaging/guides/debugging-common-issues) |
| Release | Removing an IncomingPhoneNumber releases the number. The warning precedes the operation; Nessie's outbound pause is a different action. | [IncomingPhoneNumber resource](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource) |

The selected team's number detail has separate SMS and voice agent choices.
Voice assignment reads the owned number's current `Voice` capability and belongs
to the current allocation; moving a number to another team never carries the
choice across. Assignment does not configure a voice webhook or admit a paid
call, so `voiceInboundEnabled` and `voiceOutboundEnabled` remain false until
the telephone runtime and voice billing admission are connected.

## External verification and QR handoff

Twilio documents a Compliance Embeddable for regulatory bundle submission,
currently with pilot registration. Its toll-free guide documents inquiry
initialisation, a React embed, progress/submission callbacks and session expiry.
Those toll-free APIs and expiry values must not be assumed to work for UK/Czech
mobile-number applications.

- [Regulatory Compliance Embeddable introduction](https://www.twilio.com/docs/phone-numbers/regulatory/api)
- [Compliance Embeddable FAQ](https://help.twilio.com/articles/31769870199707-What-is-the-Compliance-Embeddable)
- [Toll-free embeddable onboarding](https://www.twilio.com/docs/messaging/compliance/toll-free/compliance-embeddable-onboarding)

**Unconfirmed:** a public API supplying an extractable QR code or hosted
identity-verification URL for every mobile regulatory programme. Do not invent
an endpoint, scrape a Console QR, or treat a client-side completion callback as
provider approval. Prefer the provider's supported embedded flow; expose its
cross-device UI when supplied. Account entitlement must be confirmed first.

The `identity-demo` application deliberately exercises a **simulated provider
handoff**. Its working QR encodes a local demo URL with a 15-minute mock expiry,
not a Twilio URL or provider promise. No camera or identity bytes are collected.
Other country applications do not assert an additional camera check. Production
must only offer a handoff when the provider adapter returns that capability;
otherwise explain the supported alternative. Submission, identity verification,
bundle approval and messaging readiness remain distinct states.

The [current number setup and support contract](sms-number-setup.md) removes customer provider-setting tabs, reuses the selected team and recovers temporary regional setup failures automatically.

## Product decisions, not Twilio claims

Legal business references at organisation scope, managed through number applications; team allocation; agent assignment;
automatic-reply permission; per-number destination restrictions; paused sending;
mock prices; and sample numbers are
Nessie review decisions. None is presented as a Twilio entitlement or live limit.
Uploads in this UI review retain only synthetic file metadata in mock memory.

## Running the review

Use `pnpm --filter @nessie/admin dev:sms-review` with this worktree's
`NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`. `SMS_REVIEW_ORIGIN` may name its LAN
Admin URL so a phone can scan the mock QR. The real Admin routes are
`/admin/phone-numbers` (Numbers and Applications), the Admin menu's Phone numbers
row, and each team's Phone numbers tab. The mock's `unconfigured` scenario
(`POST /__sms-review/control` with `{ "reset": true, "scenario": "unconfigured" }`)
answers status with `configured: false` and refuses every other SMS route, as a
server without the Twilio settings does.
The Admin itself needs a secure browser context: open it on `localhost` or HTTPS,
not plain HTTP on a LAN IP. For a remote Minis preview, forward the Admin port
with SSH and open `http://localhost:<admin-port>/admin/phone-numbers`. The separate
mock handoff is a simple page that may use the LAN URL for cross-device scanning.
The preview enables `VITE_SMS_UI_REVIEW=1` only in development. The HTTP mock
server binds loopback and never forwards any request to Twilio or a real API.
Normal production builds omit the review harness. The real Phone numbers routes
and navigation use the server's configuration and permission gates.

Run `pnpm --filter @nessie/admin test:e2e:clients-sms` against that preview.
Run `pnpm --filter @nessie/admin test:e2e:clients-sms-providers` for the existing
email, Facebook and Instagram reader/composer regression at desktop/phone sizes.
Set `CHROMIUM_PATH` to the headless Chrome executable when Playwright has no
downloaded browser. Screenshots and `results.json` go to
`~/.nessie/testing/clients-sms-admin`, outside the disposable checkout;
`SMS_SHOTS_DIR` can override that directory.

The interface has all seven locale catalogues to satisfy the repository's
translation gate. Country requirement labels in the mock provider responses
remain English. Results and remaining journey coverage belong in
[the evaluation](clients-sms-ui-evaluation.md). Mock screenshots are UI evidence;
the separate actual-API browser fixture proves the production route integration.

New applications reuse only details actually saved on the business and the
latest answers in the same business's other applications. Twilio's business
classification (`business_identity`), sub-assignment (`is_subassigned`) and
registration authority (`business_registration_identifier`) are never asked:
the requirements projection marks them `internal` and the server answers them
from whether the applying organisation owns the Twilio account
(`NESSIE_SMS_OPERATOR_ORGANIZATION_ID`: `DIRECT_CUSTOMER` / `NO`; any other
organisation `INDEPENDENT_SOFTWARE_VENDOR` / `YES`) and from the business's
registered country (GB `UK:CRN`, US `US:EIN`, CA `CA:CBN`, AU `AU:ACN`,
otherwise `OTHER`), in `packages/team-admin/src/sms-applicant-fields.ts`.
The person sees only "Registered in" beside the registration number. Every
answer must be one of the values the field's own description states; when a
future value set no longer contains it, the key stops being internal and is
asked from the provider's choices. Twilio publishes these closed sets with
`constraint: null`, stating them only as "Choose one of the following values:
[…]" in the description, which is why they once arrived as free text; that
documented form is now read into the requirement's `options`, so any closed
field of any country is a choice. `comments` is optional, behind Add a note.
Keys Nessie does not know keep the generic path: a label from the machine key,
the provider's description as help, and the control the metadata implies.

## Settings disposition in this review

Number details, incoming destination, outbound pause, release and country
application/evidence are interactive. Acquisition uses the selected team;
provider service settings and routing are automatic. The destination control
offers Clients inbox and eligible agents with their shared icons. The selected
number remains an explicit sender.

International sending is enabled by support after verifying account-level geo
permission and sender/destination requirements. The customer sees the support
link, with no provider Console controls or registration form. Sender readiness
remains separate from bundle approval. The backend establishes service membership,
resumes propagation failures and catches up lost inbound callbacks as described
in [automatic setup](sms-number-setup.md). Arbitrary pool and account/subaccount
administration remain outside this surface. No account balance is invented.

Budgets/rate limits, consent storage, message redaction, document retention,
provider funding and account restrictions need their real backend contracts
before editable controls are added. MMS, link tracking, toll-free/A2P sender
onboarding, short codes, alphanumeric senders, porting and existing-number
attachment are separate extensions, not substitutes for SMS-capable mobile
inventory. Voice, emergency calling, Verify and Flex are outside this SMS UI.
Operator credentials and webhook signature validation never become ordinary
number settings. These dispositions apply to every row of evaluation section 6;
they do not claim live provider verification.

## Country-first acquisition and application-owned evidence

Phone numbers is the only organisation navigation entry. Add number asks for
the number country before the business. The business is asked only when there
is a choice: with one saved business (or none) the wizard goes straight to that
business's application for the country, with "Applying as … · Change" above it;
several businesses are one chooser with no confirmation screen. An existing
application resumes where it stands: approved opens number selection, submitted
opens its status, draft or rejected opens its requirements. A new business is
entered once inside the dynamic application. Business selection identifies the
legal end user, not a new Twilio account.

Documents are uploaded and attached at the relevant application requirement.
Each supporting-document requirement in the regulation (`requirement_name`) is
its own required slot; only its `accepted_documents` are alternatives. A slot
is named for its accepted document type, or its types joined as one choice
("Government-issued ID or Passport"). A ready document of an accepted type from that same
business is used without asking and shows as one row with Replace, as allowed
by Twilio supporting-document reuse; there is no separate document library page.
The registered-country field distinguishes the legal entity from the number
country. For German mobile applications, a German address and matching evidence
are required before submission; starting a draft is not eligibility or approval.

Source recheck: [regulation and bundle workflow](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started/create-new-bundle-public-rest-apis),
[supporting-document assignments](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents),
[bundle approval states](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles),
and [German mobile business requirements](https://www.twilio.com/en-us/guidelines/de/regulatory).
Only necessary steps appear: no identity-check tab when it is not required,
and no application wizard tabs when adding a number using existing approval.

## Number acquisition modal

Add number opens the shared Dialog over Phone numbers at `/admin/phone-numbers/new`. Each step replaces the previous screen: country, business, then the required application or number selection. Back / Next preserve selections; Back from the application saves partial details and document assignments. An existing approval skips application screens. The application detail reuses the same forms. Closing returns to Phone numbers. Country, business, application and current step survive a reload in the route query. This presentation is a Nessie UX choice; the underlying country/type/end-user requirements and approval gate still follow the Twilio sources above.

## Monthly charge notice and pricing lookup

The wizard states only that each number is charged separately every month, with
SMS usage additional. It displays final customer prices. **The calculation below
is an internal commercial rule, never customer-facing copy or API fields.** The
Nessie customer price is Twilio's monthly number cost plus **EUR 3 per number**;
individual SMS charges are Twilio's corresponding cost **multiplied by 1.15**.
The fixed EUR 3 does not apply to messages, and the 15% does not apply to rental.
Provider cost and markup stay private; the browser receives final quotes.
UOA owns customer tariff/rating authority under the existing
[customer billing standard](../standards/customer-billing.md). The production
integration must obtain UOA-authored quotes rather than calculate customer money
in Nessie. Twilio provider-cost retrieval is a separate server-only operation.
Final sample quotes vary by country: GB 5.50/month and 0.046/domestic outbound
segment, CZ 8.50 and 0.069, DE 7.50 and 0.092, all EUR. These are illustrative
customer prices, not authenticated Twilio prices. The mock returns only these
final quotes and does not retrieve or calculate provider costs.
The subsequent prepaid-billing request brings tariff administration and recurring
payment collection into scope in UOA. The integration must preserve the agreed
formula in UOA and use its dated, accepted currency policy for the fixed EUR
component and any conversion of provider costs. Missing
FX data cannot silently become a 1:1 conversion. Taxes, rounding and settlement
policy must remain explicit; no refund or proration terms have been agreed.

Number acquisition waits for UOA's verified payment of the exact monthly number
resource. Display quote expiry does not invalidate already paid terms. Browser
return, an open checkout, and a refreshed balance do not prove payment. An
unavailable paid number enters cancellation/refund recovery rather than silently
switching to another number. SMS uses UOA's existing prepaid credit account;
Nessie retains only operational references, never a balance or tariff copy.
Incoming messages remain readable even if charging or funding needs recovery.

Twilio's authenticated `GET /v1/PhoneNumbers/Countries/{Country}` on
`pricing.twilio.com` returns account-specific monthly prices by number type.
Select the `mobile` record, use `current_price` for the account's current cost
and `price_unit` for currency; `base_price` is the retail monthly price.
Missing/null pricing or no mobile record means no verified mobile quote, not
zero cost or permission to substitute another number type. Inventory and
eligibility still need separate checks. Fetch from the server so credentials
never reach the browser; keep any future Nessie customer tariff distinct from
this provider cost. No authenticated lookup has been executed in this UI review.

Messaging usage has its own authenticated
`GET /v1/Messaging/Countries/{IsoCountry}` resource with inbound rates and
outbound rates by carrier/type. A number's monthly price does not include SMS.
The displayed domestic example is not an international flat rate. Production
quotes must use the destination's actual pricing and number type, plus the
private commercial rule. Only SMS-capable mobile-number inventory is offered;
an absent mobile quote or stock never falls back to local/landline inventory.
Sources: [phone-number pricing](https://www.twilio.com/docs/phone-numbers/pricing)
and [messaging pricing](https://www.twilio.com/docs/messaging/api/pricing).

Provider response fixtures must follow the wire contract, not the UI DTO.
Twilio's official [OpenAPI Mobile examples](https://github.com/twilio/twilio-oai/blob/main/spec/json/twilio_api_v2010.json)
use lowercase `capabilities.sms`; prose calling the capability SMS is not a
JSON-key specification. The `address_requirements` value must survive inventory
validation. Paginated regulatory/document metadata must be completed or reported
unavailable, never mistaken for an absent requirement.

The live evidence upload cap is 5,000,000 bytes, matching the documented 5 MB
Supporting Documents limit. The browser and server both enforce it. Source:
[Supporting Documents](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents),
checked again on 8 October 2026.

## Cancelling an application

Cancellation follows Twilio's bundle rules (`DELETE /v2/RegulatoryCompliance/Bundles/{Sid}`
is accepted only for `draft`, `twilio-rejected` and `twilio-approved` bundles without
active number assignments; deleting unassigns but keeps the end-user and supporting
documents). A `pending-review` or `in-review` bundle cannot be deleted or withdrawn,
so Nessie marks its application cancelled and ignores later status for it. An
approval with numbers is never cancelled. See the
[evaluation](clients-sms-add-number-evaluation.md#cancel-an-application-and-start-again).
