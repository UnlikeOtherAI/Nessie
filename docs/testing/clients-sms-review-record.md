# Clients SMS Admin: review record

This records the country-first UI review with an isolated HTTP mock and normal
Admin routing. It is not live Twilio acceptance. The full acceptance contract is
[the evaluation](clients-sms-ui-evaluation.md); sources and provider boundaries
are in [the provider contract](clients-sms-provider-contract.md).

## Reachable surfaces

| Home | Route | In-context doorway |
| --- | --- | --- |
| Organisation phone numbers | `/admin/phone-numbers` | Admin organisation menu; Numbers and Applications tabs share Add number |
| Country-first acquisition | `/admin/phone-numbers/new` | Add number; country choice survives reload |
| Application details and evidence | `/admin/phone-numbers/applications/:applicationId` | Country wizard or Applications row; fields, documents, review and conditional identity handoff |
| Number selection using existing approval | Application route with `step=chooseNumber` | Confirm the approved business; no repeated application wizard |
| Number settings | `/admin/phone-numbers/:numberId` | Number row; details, destinations and messaging tabs |
| Team allocation list | `/admin/teams/:teamId?tab=phoneNumbers` | Existing Team settings Phone numbers tab |
| Responsible agent | `/admin/teams/:teamId/phone-numbers/:numberId` | Assigned number row; selected team required |
| Existing Clients inbox | `/comms/inbox` and `/comms/conversations/:id` | Existing account list and conversation rows |

There is no Our businesses page, separate business creation form or document
library. Legal businesses remain organisation-owned references, entered in
applications. Documents are attached in the relevant application's requirements;
compatible saved evidence is offered for reuse only for the same legal business.

The wizard selects the number country first. It offers a matching approved
business for confirmation, selects a sole business automatically, offers a
choice when several exist, and collects a new business in the application when
none exists or the user chooses another. Existing pending/draft applications
resume instead of duplicating. Germany can start a draft to collect its required
German address and evidence; that does not assert eligibility or approval.

All administration remains dev-review gated. Production contains no mock API
route or enabled SMS setup doorway, and no SMS delivery worker is enabled.

## Verification

Country-first browser verification is in progress. The headless runner writes
its Git revision, PASS/FAIL outcome, assertion groups, runtime errors and
provider-request count beside its screenshots outside the checkout on Minis.
The new run covers zero/one/multiple businesses, approval reuse, an alternative
business, draft/pending resumption, application-owned document upload and country
requirements, then the existing number/agent/Clients and lifecycle flows.

The preceding implementation's PR [#1161](https://github.com/UnlikeOtherAI/Nessie/pull/1161)
passed all required CI checks. Its recorded evidence was 13 focused SMS groups,
24 screenshots, 2,363 Admin unit tests, 569 schema tests and focused email/Meta
reader/composer checks at desktop and phone sizes. That is historical evidence,
not a certification of the revised acquisition flow.

The broad legacy Clients/Meta suites previously failed on unrelated stale Back,
saved-reply, removed Team dropdown and phone Add channel expectations. These
remain failures, not a green regression result. Their affected reader/composer
paths have a separate focused runner; no shared composer change is made here.

## Acceptance boundary

Focused browser groups are narrower than the 141 acceptance cases and ten full
scripts in the evaluation. Case IDs not independently recorded remain NOT RUN;
the ten scripts remain NOT RUN as complete scripts. Live document bytes/privacy,
provider approval, international delivery, opt-out/agent execution, fee/funding
failures, purchase reconciliation, every locale/zoom/theme and real auth/webhook
enforcement are not certified by this mock UI review.

Live hosted/embedded identity handoff is blocked on provider confirmation. The
mock QR demonstrates the interface only. No real identity documents should be
uploaded and no Twilio phone number is purchased by this preview.

## Number acquisition modal

Add number opens the shared Dialog over Phone numbers at `/admin/phone-numbers/new`. Each step replaces the previous screen: country, business, then the required application or number selection. Back / Next preserve selections; Back from the application saves partial details and document assignments. An existing approval skips application screens. The application detail reuses the same forms. Closing returns to Phone numbers. Country, business, application and current step survive a reload in the route query. This presentation is a Nessie UX choice; the underlying country/type/end-user requirements and approval gate still follow the Twilio sources above.
