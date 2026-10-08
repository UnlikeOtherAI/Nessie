# SMS Admin review: provider contract

Checked against official Twilio documentation on 2026-10-08. This is the
source ledger for the mock UI, not a claim that a live integration exists.
Recheck each row when implementing the corresponding provider adapter.

| UI step or setting | Verified provider behaviour | Source |
| --- | --- | --- |
| Choose business and country | Regulatory requirements are selected by number country, number type and end-user type. The end user is the business actually using the number. | [Regulatory API workflow](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started/create-new-bundle-public-rest-apis), [End users](https://www.twilio.com/docs/phone-numbers/regulatory/api/end-users) |
| UK mobile business application | Worldwide business address allowed. Collect business name, registration authority/number, website, representative name, reachable non-CPaaS mobile and work email, classification and applicable reseller declaration. The business row does not require document uploads in the published guideline. | [UK guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/gb/regulatory) |
| Czech mobile business application | Registered business address may be worldwide. Business-register evidence, registration number, representative identity, authority and address are required. | [Czech guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/cz/regulatory) |
| German mobile business application | German address matching the accepted German business evidence is required. UK registration alone is insufficient. | [German guidelines, Mobile / Businesses](https://www.twilio.com/en-us/guidelines/de/regulatory) |
| Dynamic form / document reuse | Regulations and document-type metadata determine required attributes and evidence. Supporting documents may be assigned to multiple bundles; that does not transfer country approval. | [Regulatory APIs](https://www.twilio.com/docs/phone-numbers/regulatory/api), [Supporting documents](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents) |
| Submission / status | Bundle evaluation and provider review are separate. Status callbacks and bundle reads report provider status; an application submit button cannot approve it. | [Bundles and statuses](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles) |
| Number selection | Search the Mobile resource with SMS capability. Inventory, regulatory eligibility and purchase are separate. No substitution of local, toll-free or alphanumeric senders. | [Available mobile numbers](https://www.twilio.com/docs/phone-numbers/api/availablephonenumber-mobile-resource) |
| Messaging settings | Smart Encoding and queue validity belong to a Messaging Service. Validity is 1–36,000 seconds. Inbound routing and delivery callbacks can be service- or sender-owned. Nessie owns these routing URLs. | [Service resource](https://www.twilio.com/docs/messaging/api/service-resource), [Messaging Services](https://www.twilio.com/docs/messaging/services) |
| International sending | Twilio geo permissions are account-wide, Console-only mutations. Nessie's per-number allowed destinations are a separate product restriction and cannot override Twilio. | [SMS Geo Permissions](https://www.twilio.com/docs/messaging/guides/sms-geo-permissions) |
| Segment estimate | Encoding and concatenation affect segment count; Smart Encoding can change the result. Billing is per segment, not per conversation message. | [SMS character limits](https://www.twilio.com/docs/glossary/what-sms-character-limit) |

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

## Product decisions, not Twilio claims

Business inventory at organisation scope; team allocation; agent assignment;
automatic-reply permission; per-number destination restrictions; paused sending;
mock prices; sample numbers; and the demo's PDF/JPEG/PNG, 10 MB upload limit are
Nessie review decisions. None is presented as a Twilio entitlement or live limit.
Uploads in this UI review retain only synthetic file metadata in mock memory.

## Running the review

Use `pnpm --filter @nessie/admin dev:sms-review` with this worktree's
`NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`. `SMS_REVIEW_ORIGIN` may name its LAN
Admin URL so a phone can scan the mock QR. The real Admin routes are
`/admin/businesses`, `/admin/phone-numbers`, and each team's Phone numbers tab.
The preview enables `VITE_SMS_UI_REVIEW=1` only in development. The HTTP mock
server binds loopback and never forwards any request to Twilio or a real API.
Normal production builds omit the navigation entries and refuse the review pages.

The implementation is still under verification. Results and the remaining
journey coverage belong in [the evaluation](clients-sms-ui-evaluation.md).
Review copy remains English until UI approval, following the UI design skill's
review-before-translation sequence. All locale catalogues use that one review
catalogue; the two navigation doorways are translated. This is not a translated
or production-ready Twilio integration.
