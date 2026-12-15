# Clients SMS Admin: review record

This records the country-first UI review with both an isolated HTTP mock and
the actual API/provider-transport fixture. It is not live Twilio acceptance.
The full acceptance contract is
[the evaluation](clients-sms-ui-evaluation.md); sources and provider boundaries
are in [the provider contract](clients-sms-provider-contract.md).

## Reachable surfaces

| Home | Route | In-context doorway |
| --- | --- | --- |
| Organisation phone numbers | `/admin/phone-numbers` | Admin organisation menu; Numbers and Applications tabs share Add number |
| Country-first acquisition | `/admin/phone-numbers/new` | Add number opens a modal over the inventory; Back / Next show one step at a time |
| Application details and evidence | `/admin/phone-numbers/applications/:applicationId` | Country wizard or Applications row; fields, documents, review and conditional identity handoff |
| Number selection using existing approval | Acquisition modal with `step=chooseNumber` | Confirm the approved business; no repeated application forms |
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

At the recorded mock-review revision, administration remained dev-review gated,
with no production mock route or enabled SMS setup doorway. Subsequent production
adapter/domain work has a separate [verification ledger](clients-sms-production-provider.md);
the mock results below do not certify that implementation.

## Verification

The full focused headless runner passed 13 assertion groups at `823578f12` on
Minis, with zero browser runtime errors and zero provider requests. It covers
zero/one/multiple businesses, approval reuse, an alternative business,
draft/pending resumption, application-owned uploads, country requirements,
Back/Next preserving number selection and consent, then the existing
number/agent/Clients, handoff and lifecycle flows. Evidence is under
`C:/Users/ondre/.nessie/testing/sms-country-first/verified` on Minis.

A subsequent focused headless check at `67a1a0722` passed final-price rendering
for GB and CZ at 390 and 1280 px, different country quotes, mobile-only choices,
no markup/provider-cost disclosure, no horizontal overflow and a 44 px close
target. German evidence no longer offers the incompatible UK registration
document. Its five screenshots and result record are in the sibling `pricing`
directory. Prices remain samples; no authenticated provider lookup was made.

Eight shared Dialog close-path tests and Admin typecheck passed before the final
copy-only revisions. Focused ESLint and seven-locale translation lint passed
after the final price changes. Earlier full translation, navigation and Markdown
gates passed; their latest documentation-only revision is checked separately.

The durable full runner passed all 14 assertion groups at `5001a2885` on Minis,
including GB/CZ final-price rendering at both widths, strict public inventory
fields, mobile-only choices and incompatible German evidence refusal. Browser
runtime errors and provider requests were both zero. Screenshots and the exact
result are in `C:/Users/ondre/.nessie/testing/sms-country-first/durable-pricing`.
Focused fixture ESLint, Markdown structure and navigation-surface gates passed
at the same revision. The mock purchase now retains its own country's quote.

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

Focused browser groups are narrower than the 147 acceptance cases and ten full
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

## Visual review decisions

The required Opus first-time-user review inspected 18 desktop/phone screenshots. Its concrete fixes were adopted: fixed dialog header and footer around a scrolling body, 44 px footer/close targets, no focus outline on the non-interactive context line, a separate German business-address field, country-of-incorporation wording, simpler form instructions and pending status beside submitted details. Additional captures cover the empty first application, one unapproved business, pending with Done and number selection.

Back / Next labels remain as explicitly requested. The evidence selector remains beside upload so a person can reuse an existing file or provide a replacement. We retain visible field labels and required markers for accessibility and mixed country requirements. No fixed step total or review ETA is invented: the path depends on existing approval and provider requirements. The UK sample has no supporting-document requirement; its submitted summary therefore has no document rows. The saved application detail remains a separate status/evidence surface and reuses the same form components.

The second review's layout and flow fixes were also adopted: bottom spacing
above the fixed footer, an Application submitted heading, removal of pre-submit
advice after submission, visible Saving status, and explicit scrolled document
captures. A third review of 12 updated screenshots found no remaining blocker.
Its still images cannot prove an in-flight save; that limitation is retained.
Price formatting and incompatible German evidence were corrected in the final
pricing pass. The country/type/legal-business labels stay explicit to distinguish
number country from incorporation and a legal entity from Clients contacts.
Mock qualifiers remain so sample approval and prices cannot be mistaken for live
provider facts. Fixed step totals, review times and new billing controls are not
added. All review output remains alongside the screenshots on Minis.

The final review passed the four country-price screenshots at both widths.
Its initial Germany/source concern came from an outdated review checkout;
after updating that checkout, the reviewer confirmed both concerns resolved.
The Germany option-count assertion and GB/CZ final-price, mobile-only and
privacy checks now live in the durable full runner. The original review used
an ad-hoc headless check; the new runner's execution is recorded separately.
The final evidence and source-confirmation reports
are in `pricing/opus-review.txt` and `pricing/opus-source-confirmation.txt`.
Markdown structure and navigation-surface gates passed at `8b06f3a25`.

## Shared-contract verification

At `751b99bdb`, the full mock runner passed all 16 assertion groups on Minis,
including document-type attributes and address creation, changed-price consent,
expired/missing quote blocking, and the previous complete country-first flows.
Browser runtime errors and provider requests were both zero. Evidence is in
`C:/Users/ondre/.nessie/testing/sms-country-first/quote-consent` on Minis.
The Turbo admin unit gate passed 2,365 tests with no failures or skips, with
`DATABASE_URL` exported. Admin typecheck passed at `3adcfd1ea` (11 tasks).
At `6da776310`, the full mock runner passed all 17 assertion groups with zero
browser errors and zero provider requests. Its 65 screenshots are in
`C:/Users/ondre/.nessie/testing/sms-country-first/document-final` on Minis.
This includes contact email, expired approvals, fixed-footer price consent and
metadata-only evidence creation. Admin typecheck passed all 11 tasks at that
revision. The actual API browser runner was still pending at that checkpoint.

The next Opus review inspected all 58 screenshots from that gate. Adopted
findings: keep price consent in the fixed wizard footer, include its final
monthly amount, hide consent when no current quote exists, capture changed
prices and address creation, distinguish existing evidence from adding a new
document, and keep destination checkbox labels constant. Those changes passed
the `6da776310` rendered run. Provider documentation also established that evidence
files are not universally required; the form now accepts metadata with an
optional file and leaves acceptance to provider evaluation.

Not adopted: inter-section links and renamed Next buttons conflict with the
user's explicit navigation choices; a fixed expiry time, universal 160-character
part size, free incoming texts and review times would invent provider facts.
Sample/QR qualifiers remain necessary for the review. Live QR is unavailable.
Description stays available as requested. Price-at-country-selection would need
an authoritative quote surface not yet exposed by billing. The current visible
application tabs are conditional rather than a promised total number of steps.
The submitted form remains readable through Back, which does not reopen it for
editing. Status explanations and incomplete screenshots remain review work.

The backend-integrated application now persists a separate contact email when
Save draft is used on the review screen. An interrupted submission displays its
saved operation instead of editable fields or another Submit button. An
uncertain outcome offers Check status; a safely resumable saved step offers
Continue. The durable mock runner passed reload and recovery at both widths
at `79a8e5e1e`. Actual API recovery remains a separate
provider-adapter/database assertion, not something the mock can establish.

Opus inspected all 65 `document-final` screenshots and found no blockers.
Adopted follow-ups reuse the existing evidence summary before submission, show
the saved contact in submitted details, label the identity status, distinguish
Cancel address from Cancel document, clarify the existing-document selector,
make sample consent an explicit agreement, and explain a changed price. The
footer has a divider and unavailable/expired prices omit a dangling sample label.
Refresh prices was already enabled after its request settles; the runner now
asserts that explicitly. These follow-ups passed the `79a8e5e1e` rendered run. A renewal
owner, provider turnaround time and broader country availability remain unknown;
the UI does not invent them. Country-address picker and shared agent-picker
layout changes were not required to resolve a blocker and remain outside this
focused follow-up.

The first contact-persistence recheck at `d319c0c69` found that the review
worktree still had the older compiled schema. The mock API had persisted the
new contact, but that old client schema stripped the field. Rebuild the shared
schema dependency before rerunning; the application has no local fallback DTO.

Routing retains Continue setup for uncertain outcomes: its server recovery proves
the existing service before completing configuration, without recreating it.
Submission instead offers Continue only for pending/failed saved steps and
Check status for an uncertain provider create. The browser recovery case covers
both doorways. The `dc43cf224` admin lint, seven-locale translation check and all
11 typecheck tasks passed; that browser run stopped at a country-change timing
race. The runner now waits for the selected-country URL and requirements before
advancing and captures the actual business selector after opening it.

At `79a8e5e1e`, all 18 mock browser groups passed on Minis, with zero browser
runtime errors and zero provider requests. The evidence is in
`C:/Users/ondre/.nessie/testing/sms-country-first/submission-settled`. It includes
contact persistence, the shared application summary, changed-price explanation,
explicit consent, optional evidence files, expired approvals and submission
recovery. The separate focused email/Meta regression passed at 390 and 1280 px;
its four result groups and screenshots are in `integrated-providers/providers`.
This does not turn the broader legacy suites or unexecuted acceptance cases green.

At `fa5ef0f12`, the focused `--recovery-only` group passed at both widths and
also proved that uncertain routing retains Continue setup. Its evidence is in
`C:/Users/ondre/.nessie/testing/sms-country-first/routing-recovery`. Focused ESLint
for the recovery component and runner passed at integration revision `d07794d3b`.
The actual API browser evaluation has its own result below.

The focused Opus follow-up examined 20 changed screenshots and found no blockers.
Adopted: recovery headings distinguish unconfirmed from interrupted submission,
Continue is the primary recovery action, routing copy explains that continuation
checks existing configuration first, and file guidance sits with the file input.
The routing fixture now shows Setup instead of an inconsistent Active status.
These follow-ups passed their focused rerender at `80d345fd7`; evidence is in
`recovery-copy`. Seven-locale translation and focused ESLint passed, followed by
all 11 Admin typecheck tasks at `f519177ef`. Continue setup remains available
without a prior manual status check because the backend performs that check itself
and does not repeat an uncertain create. Further sample wording, address country
picker and fixture expiry refinements were nonblocking and were not adopted in
this backend integration. Sample data remains explicitly marked throughout the
preview; still images do not establish behavior, which has separate assertions.

## Actual API browser verification

At `6bcea671a`, all six actual-API groups passed on Minis at 390 and 1280 px,
with zero browser runtime errors and zero live provider requests. The browser
used ordinary Vite, registered owner/member sessions, normal authorization,
PostgreSQL and FileService. Only the server's Twilio transport was simulated.
Evidence and ten screenshots are in
`C:/Users/ondre/.nessie/testing/sms-country-first/actual-api-evidence`.

The run proves mobile-country selection and approval reuse, missing customer
quotes blocking purchase, number edits surviving reload, a new legal application
with address and synthetic PDF, saved contact email, submission and pending state
surviving reload, selected-team agent assignment, and a member's read-only team
view with organisation inventory denied. Bound-UOA access has separate database
tests; this browser fixture is an unbound local installation.

Two harness corrections preceded the pass: explicitly allow the custom Admin
origin, and wait for uploaded evidence to become selected before clicking Next.
The native form correctly refused to advance while its required selection was
empty. The runner now records rejected writes and screenshots failures. Focused
runner ESLint passed. The exact fixture organisations, test principals and three
synthetic files were removed after the run, and the mock preview was restored.
Start the served fixture in an interactive tool session if using stdin `close`;
ordinary closed stdin cannot deliver the cleanup command.

No live Twilio approval, purchase, release, international delivery or billing was
performed. UOA customer quotation/rating and destination admission remain absent;
paid acquisition and outbound sending stay disabled. Generic hosted identity/QR
and approval renewal remain unsupported rather than simulated in production.

The final actual-API rerun at `10afb4456` passed all six groups, with zero browser
errors and zero provider requests, after adding the full selected legal address
to the review summary. Its evidence is in
`C:/Users/ondre/.nessie/testing/sms-country-first/actual-api-final`. Both widths
assert the address before submission and prove that Back after submission opens
read-only details. The member view exposes its disabled automatic-reply setting.
Opus reviewed all ten final screenshots and found no remaining blockers. The
file label followed by the separate legal address was judged clear enough and
retained; no new features or styling changes were added from that review.

At that same revision, focused UI/runner ESLint, all seven locale catalogues,
Markdown structure and navigation-surface checks passed; Admin typecheck passed
all 11 tasks and the team-admin build passed all 16 tasks. The served fixture
closed successfully through its stdin cleanup command, and the mock preview
was restored on the same ports. Backend unit/database checks are recorded in
the [production boundary ledger](clients-sms-production-provider.md).

## UOA pricing and prepaid extension — 8 October 2026

This extension supersedes the earlier payment-collection deferral. The full
mock Admin browser suite passed on Minis at `71b8f6620`, including the original
application and assignment journeys, regional final prices, payment return and
team prepaid controls. Evidence is in
`C:/Users/ondre/.nessie/testing/sms-prepaid-consumer`. These browser fixtures do
not prove UOA settlement or a live Stripe/Twilio transaction.

At `30f26826a`, the focused `--billing-only` browser run passed all four groups
at 390 and 1280 px. It covered frozen number/price display, unpaid and processing
returns, explicit paid continuation, missing billing initiation, cancellation
surviving reload, and choosing again only after confirmed cancellation. Incoming
funding survived reload; a lost response reused its request key and increased
the reservation once. A typed insufficient-credit refusal preserved the entered
amount and exposed the existing Manage credits doorway. Artifacts and
`results.json` are in
`C:/Users/ondre/.nessie/testing/sms-prepaid-billing-final`.

At that revision, focused ESLint, all seven locale checks, the raw UI-string
gate and Admin typecheck passed on Minis. The six composer reply-failure unit
tests subsequently passed at `bf1f3dd10`, including the distinction between a
verified prepaid refusal and an uncertain generic failure: only the former
restores an editable draft with a fresh send key.

The first Opus screenshot review identified hidden accepted number/price,
confusing paid/processing headings, mobile pricing below the initial viewport,
and unclear team funding context. The changes show the accepted number and
monthly price before payment, use separate state headings, place prices directly
after the number selector, and explain prepaid team funding. The consent remains
in the scrollable form with reachable footer actions. Text prices remain visible
because they are an explicit customer requirement; a suggestion to omit them was
not adopted. No number-hold or guaranteed-refund wording was added without
provider evidence. Cancellation must complete before a different number is
selected. Final rendered review and producer financial tests remain separate
delivery gates; the passes above do not claim those gates completed.

### Integrated Admin and payment verification

At `d833a9791`, after integrating the current shared Admin design, all 20 mock
browser groups passed at 390 and 1280 px with no browser errors or provider
requests. The immutable run evidence is
`C:/Users/ondre/.nessie/testing/sms-prepaid-admin-integrated/results.json`.
Admin typecheck, package-local Admin lint, all seven locale catalogues and the
raw UI-string gate also passed on Minis.

The visual review of 19 billing screenshots caught a payment recovery button
clipped by the new shared footer layout and unclear pending-cancellation copy.
At `2d234d78a`, the footer wraps within the dialog and all seven locales explain
that payment or required refund confirmation must precede a replacement request.
The four focused billing groups passed again; their durable evaluation checks
the already-paid action's viewport bounds. Evidence is
`C:/Users/ondre/.nessie/testing/sms-prepaid-footer-final`. Opus reviewed all eight
changed payment screenshots and reported both blockers resolved with no new
blockers. Optional cosmetic changes were not required; no automatic refund or
timing guarantee was added.

The actual-API paid browser at `e6fdcfa08` passed on Minis, using the real session,
CSRF, database, routing and number adapter with synthetic billing/provider
transports. It proved zero acquisitions before payment, one acquisition after
explicit paid continuation, one payment resource throughout reload, and durable
organisation-to-team assignment. Browser errors and external requests were
empty. Evidence is `C:/Users/ondre/.nessie/testing/sms-paid-actual-sol/results.json`.
The dedicated servers, synthetic records and authentication metadata were cleaned.
This browser run does not prove agent financial delegation or UOA settlement;
those have separate API and producer database tests.

Consumer verification passed 45 SMS tests and 18 API tests at `486a26237`, plus
the session-renewal API case at `8c723df0e`. API and worker typechecks passed.
The six API line-length issues found by CI were corrected at `0bbb24d1d` and both
API and team-admin package-local lint passed. Producer financial verification
and final CI remain separate delivery gates.

### Final prepaid financial gate — 9 October 2026

UOA's integrated billing source at `a508c2851bc842581cac64a266a520834e776ede`
passed 13 migrated PostgreSQL financial tests on Minis. These cover exact paid
monthly admission, actual-cash verification, one-winner dispatch, duplicate
settlement, insufficient-credit refusal without a reservation or budget hold,
immutable accepted terms, settlement after configuration changes, per-segment
overcharge reconciliation, inbound funding and shared-wallet contention.
The providers and Stripe responses were synthetic throughout.

The focused producer unit gate passed 38 tests and the public billing protocol
passed 53 tests. All four UOA operator browser cases passed in Chrome at desktop
and mobile widths, including evidence acceptance retries and existing-refund
verification. The workspace build, API/Admin typechecks and changed-file lint
were exercised separately. The final Nessie vendor verification confirms that
the complete official protocol package matches that UOA source byte for byte.

This verification does not enable live SMS. Production still requires private
commercial configuration, dedicated credentials, accepted FX/route evidence and
the independent destination-permission integration. Country pricing alone does
not establish permission to send. Twilio's
[Message resource](https://www.twilio.com/docs/messaging/api/message-resource)
was rechecked for actual segment counts and delayed message-price availability;
an absent price remains unresolved rather than being treated as free usage.

## Admin restore and the server without SMS — 11 October 2026

Executed for the [surface inventory](clients-sms-ui-evaluation.md#surfaces-doorways-and-the-unconfigured-server--11-october-2026)
at `1f3a7d70a` (Admin and API code identical to `63bb03f9b`), with the servers on
Maxis and headless Chromium on Minis through SSH port forwarding:

- `test:e2e:clients-sms` against `dev:sms-review`: all 22 groups passed,
  including the new NAV-01a, NAV-07 and CFG-01 to CFG-04 at 1280 and 390 px, with
  no browser errors and no provider requests. The same suite had passed in full
  on the unchanged base `8e094f94e` before the restore.
- `test:e2e:clients-sms-production` against the actual API fixture: passed at
  both widths after two stale assertions were corrected (the purchase step's
  action is Continue to payment; the automatic-replies control is a switch). The
  selected-team agent save now asserts the `PREPAID_UNAVAILABLE` refusal with
  nothing written, because the fixture has no UOA SMS machine authority.
- `test:e2e:clients-sms-unconfigured` against the same fixture started with
  `SMS_API_FIXTURE_UNCONFIGURED=1`: passed at both widths and for a member; only
  `/api/sms/status` reached the API.
- `api/test/sms-api.test.ts` and `api/test/sms-unconfigured-api.cases.ts` on a
  dedicated migrated PostgreSQL database: 6 of 6 passed (CFG-05 and the
  refused agent save).

Before the restore, the same unconfigured actual API answered status with
`configured: false` and the directory with `503 SMS_NOT_CONFIGURED`, and the
page showed the old sentence above "This information could not be loaded",
re-requesting the directory every ten seconds. The never-settling Loading line
reported from production was not reproduced locally, because this fixture is an
unbound installation. The likely cause is that on a UOA-bound organisation the
directory read waited on the organisation-administration check against UOA
before it could refuse; the restore takes that check and the read itself out of
the unconfigured path. Production logs were not read. Every provider operation
in these runs was mocked or simulated.
