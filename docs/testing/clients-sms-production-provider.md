# SMS production provider boundary

## Inbound delivery audit — 2026-10-26

PR #1480 merged at 22:39 UTC. Its parser and regional recovery captured two
Apple callbacks as processed denied receipts but did not create inbox rows.
The matching IE1 IDs are `SM0019f6fee6372a067d4dad194e6da085` and
`SM6f686e38afe8d84a352383af71c53e0f`; Twilio retains their original 11200
delivery errors. The audit never prints provider text or verification codes.

Regional inventory contains one acquired number, `+447863754949`. The routing
API selects IE1; its number callback is POST to the public inbound endpoint
with allocation `7f5608e4-f5c9-49cb-8b2d-7a7f65fb15ac`. The messaging service
uses that number callback and includes that exact number. US1 has no inbound
history. IE1 has six inbound IDs: the two missing Apple messages above and
four ordinary-number messages already present once each in the allocated
team's Clients inbox. Both Apple receipts lack a sender subject. Their team
allocation is active and has no personal owner.

The other configured database numbers, `+447463595266` and `+447782222459`,
are unacquired, have no provider SID or allocation, are absent from both
regional acquired-number inventories and have zero inbound provider records.
They cannot receive SMS until acquisition and allocation complete.

UOA checks were also signing local tenant UUIDs instead of the team's bound
UOA references. The shared SMS admission client now signs the UOA scope and
validates it before returning local routing evidence. Previously denied IDs
remain denied; recovery grants no identity or responder authority.

The [inbox delivery contract](sms-inbox-delivery.md) defines the automatic
projection repair and the focused gates. After deployment, compare all six
IE1 IDs against one readable message per ID at the original endpoint, then
repeat after another sweep. Check denied sender status, null human identity,
and absence of automatic dispatch or agent execution for the Apple IDs.
The delivery PR records the deployment revision and final per-number counts.

## Live setup diagnosis — 2026-10-14

The UK number ending 4949 was acquired through the customer journey for
UnlikeOtherAI Ltd after approval of the displayed GBP 4.49/month price. The
checkout identified itself as Stripe Sandbox; this is not proof of a live card
charge. A read-only regional provider query confirmed the real inbound text
`Ahoj`, while Nessie had no receipt for its allocation. The saved routing
operation was uncertain after IE1 propagation error 21669. Its service membership
subsequently existed, but unconfigured `sms_method: null` failed the adapter's
parser before the webhook could be written.

[Automatic setup and recovery](sms-number-setup.md) documents the root fixes:
accept nullable unconfigured routing, resume the admitted operation in the
worker, recover provider-authenticated inbound history and publish an inbox
update through the existing socket. Domestic sender and destination verification
both returned true for this exact number in the production runtime. Delivery
after deployment and a paid outbound message are separate verification steps;
the diagnosis alone proves neither.

## Historical implementation and verification — 2026-10-08

Production revision `6c91fba42` connects the existing Admin/Teams phone-number
surfaces and Clients inbox to durable SMS domain services, authenticated API
routes, signed callback intake and worker delivery. Legal drafts, structured
addresses, private evidence, evaluation/submission, number routing and lifecycle
recovery use the documented Twilio adapter. Immutable allocation attribution,
fresh UOA authority, revision fences and uncertain-operation recovery remain
enforced across callbacks and concurrent mutations.

The final Minis gate passed focused ESLint, dedicated-database migrations and
Prisma generation, 24 domain/provider tests and 39 authenticated API tests with
zero skips, API/worker typecheck (36 tasks), and worker build (32 tasks).
The post-integration fixture gate at `d782adc4a` additionally passed all 53 API
tests and 24 domain tests with zero skips (37 Turbo tasks, 2m13.265s), including
agent to-do creation, signed/download attachment authorization and canonical
bound org-wide team reach. Focused ESLint and migration/generation checks passed;
this fixture correction changes no production permissions or runtime code.
The real API browser run at integration revision `10afb4456` passed six groups
at 390/1280 widths, including address/file/contact submission and reload,
number settings, responsible-agent assignment and member restrictions, with
zero page errors or live provider requests. Legal-address summary, submitted
Back read-only behavior and member controls were verified; the final ten
screenshots had no visual-review blockers. Fixture cleanup completed through
its stdin close command and the original mock preview was restored.

Customer purchase/send quotation and rating remain unavailable until a supported
UOA SMS quote contract exists. No customer money or FX policy is calculated
locally. Destination/account permission verification remains an explicit
injected authority and has no fabricated readiness fallback. Hosted identity
QR flow and expired-approval renewal remain unsupported. No live purchases,
sends, releases, legal submissions or financial transactions were test actions.

## Official sources and dated implementation checkpoints

Implementation source ledger, checked 2026-10-08 against official Twilio docs.
This records adapter coverage, not a live purchase, legal submission or SMS send.
The checkpoint notes below describe their named revisions on that date;
historical pending/failure statements are superseded by the current gate above.

The injected transport in `packages/team-admin/src/sms-provider-request.ts`
uses fixed Twilio origins, HTTP Basic API-key authentication, bounded timeouts
and refused redirects. Error bodies never become customer messages. A timeout,
5xx or unreadable mutation response is uncertain and cannot justify repetition.
Reads are separately retryable. API-key secrets do not authenticate webhooks.

| Boundary | Official contract |
| --- | --- |
| Monthly cost input | [Phone-number pricing](https://www.twilio.com/docs/phone-numbers/pricing): select exactly one mobile `current_price`; nullable country response is unavailable. |
| Message cost input | [Messaging pricing](https://www.twilio.com/docs/messaging/api/pricing): preserve separate destination/carrier/MCC/MNC/type and inbound/outbound rates. |
| Mobile inventory | [Mobile resource](https://www.twilio.com/docs/phone-numbers/api/availablephonenumber-mobile-resource): query Mobile with `SmsEnabled=true`; refuse other-country or unsupported entries. The listing is a different sample on every read; purchase confirms the chosen number with `Contains=<E.164>` and the same filters. |
| Exact acquisition, routing and release | [Incoming numbers](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource): exact PhoneNumber, optional BundleSid, number-owned SmsUrl; DELETE releases. |
| Dynamic regulatory requirements | [Regulations](https://www.twilio.com/docs/phone-numbers/regulatory/api/regulations): country/mobile/business with constraints; never infer no-bundle eligibility from an empty or incomplete list. |
| Legal end user | [End users](https://www.twilio.com/docs/phone-numbers/regulatory/api/end-users): business attributes are provider submission evidence, not SSO human profiles. |
| Document metadata and bytes | [Document types](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-document-types), [Supporting documents](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents): multipart File uploads use the distinct `numbers-upload.twilio.com` origin. |
| Application | [Bundles](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles), [Item assignments](https://www.twilio.com/docs/phone-numbers/regulatory/api/item-assignments), [Evaluations](https://www.twilio.com/docs/phone-numbers/regulatory/api/evaluations): evaluation and pending-review submission do not approve. |
| Service membership/settings | [Services](https://www.twilio.com/docs/messaging/api/service-resource), [Service phone numbers](https://www.twilio.com/docs/messaging/api/phonenumber-resource): explicit From remains fixed; service settings affect its named members. |
| Text send and reconciliation | [Messages](https://www.twilio.com/docs/messaging/api/message-resource): persisted send status and MessageSid, explicit From plus service, configured status callback. |
| Callback authentication | [Security](https://www.twilio.com/docs/usage/security): HMAC-SHA1 with account Auth Token, exact configured public URL and alphabetically sorted original form fields. |

## Customer quotation authority

Twilio prices are private provider inputs, preserved as decimal strings. They
are never browser quotes. [Customer billing](../standards/customer-billing.md)
assigns customer rating, tariffs and currency policy to UOA. The adapter's
`SmsQuoteAuthority` is injected; its output is a strict final-price projection.
Nessie contains no commercial formula, FX conversion, local tariff or billing
state. Until a supported UOA SMS quotation and verification contract exists,
the production boundary refuses with `QUOTE_AUTHORITY_UNAVAILABLE` before
fetching costs. The mock review's illustrative final prices remain synthetic.

Generic mobile hosted identity/QR, Console geo-permission mutations and
Advanced Opt-Out configuration are not invented by this adapter. Supported
entitlement and routing readiness must be established independently.

## Verification

`packages/team-admin/test/sms-provider.test.ts` injects transport into real
production adapter functions. It covers exact cost precision, missing/null and
ambiguous mobile prices, carrier rates, absent quotation authority, mobile-only
inventory, uncertain mutations, sanitized errors and exact-URL/all-fields
callback authentication. No real financial, document or messaging operation is
authorized or executed by these fixtures. Domain integration and rendered
journeys require their own recorded evidence before delivery is complete.

## Lifecycle and address boundary

The Mobile response uses documented lowercase `capabilities.sms` and exposes
`address_requirements` separately from bundle approval. Structured address creation,
read and uncertain-operation reconciliation follow the [Address API](https://www.twilio.com/docs/usage/api/address).
Addresses belong to the same legal business as acquisition, with `none/any/local/foreign`
checked independently. Automatic address correction is disabled; validation errors
require an explicit corrected submission. An AddressSid is not supporting-document
approval and never replaces regulatory evaluation.

Acquisition and release persist their dispatch claim before provider effects.
Malformed successful responses are uncertain. Failed acquisition does not retain a
live E164 reservation; release reconciliation reads the exact persisted NumberSid.
Callback intake requires an immutable allocation id for inbound events, including
delayed first deliveries, and the persisted send key for status callbacks. Static
unscoped inbound callbacks are refused. Allocation routing configuration must
establish that URL before readiness can become active.

Initial Minis Turbo gate at11682b547: FAIL before test execution (unclosed provider configuration function). Dependency build closure passed; zero assertions or domain coverage. The source error is corrected in the subsequent checkpoint; rerun evidence is pending.

Minis focused adapter gate at89399a1cb: PASS,8 tests,0 skipped. All499
migrations applied to the dedicated `sms_sol_20261008` database and Prisma
client generation succeeded. This gate contains provider assertions only;
domain transaction and rendered user-flow evidence remain pending.

Delivery receipts retain terminal provider failure against older success statuses.
A `delivered` status, and `read` where the channel reports it, also stamps the
reply's `deliveredAt`/`readAt` receipt (once, on a sent reply, never earlier than
the reply), which the Inbox draws as ticks; a late `delivered` never lowers a
`read`, and a failure arriving after either is ignored as older
([receipts](../standards/clients-meta-channels.md#receipts),
`packages/team-admin/test/sms-delivery-receipts-db.test.ts`).
Successful settlement retains the exact captured inbound attribution so a late
failure restores those obligations only, preserving later explicit human states.
Retired allocations may record STOP but cannot re-enable a current sender through
late START. Release reconciliation rechecks the locked operation/revision before
applying a provider read, so a stale read cannot revive a released number.

Provider status settlement is shared by HTTP send completion and webhook processing,
including callbacks that arrive before the HTTP response. Terminal provider status
is durable. Unsupported nonempty regulatory constraints fail explicitly rather
than generating an incomplete form. Focused database fixtures use real transactions,
immutable receipt attribution, and overlap barriers for release/reconciliation;
no fixture performs a live provider action.

Application draft/status services resume the business/country application,
retain provider metadata, gate document reuse by the same legal business, and
refresh exact account/regulation bundle status without treating provisional
approval as purchase permission. User-facing API and document-byte integration
are still pending at this checkpoint.
The worker's review sweep repeats that refresh every ten minutes for each
application still under review (`sweepSmsApplicationReviews`; see
[deployment configuration](../deployment/configuration.md#clients-sms-runtime)).

The production API now has SMS configuration/status, current mobile inventory,
regulatory requirement, application draft/status and signed callback routes.
`TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`,
`TWILIO_AUTH_TOKEN` and exact HTTPS `NESSIE_SMS_PUBLIC_ORIGIN` are required.
The account Auth Token signs callbacks; API-key secret never substitutes for it.
Partial configuration disables provider routes honestly. Quote authority absence
is localized to monetary actions; inventory and legal management remain usable.
The worker consumes persisted receipt jobs with the existing Clients wake path.
The [deployment configuration](../deployment/configuration.md#clients-sms-runtime)
documents these keys and the existing shared Compose env_file for API and worker.
Rendered real-API verification remains a delivery gate.

Minis gate at8fab1b699: PASS, team-admin typecheck and11 SMS adapter/regulatory
assertions,0 skipped;500 migrations applied to dedicated database. Later domain
race fixtures, registered API/worker and routing setup require the next gate.

Reallocation now clears routing readiness and leaves the new endpoint read-only.
Routing configuration persists its claim before creating the per-number service,
sets the immutable allocation webhook URL, and activates only after reading exact
number callback routing, same-account service membership/settings and current legal
approval. Uncertain service creation never silently creates a second service.

First inbound delivery now verifies the persisted MessageSid/account/from/to and
`date_created` through the [Message API](https://www.twilio.com/docs/messaging/api/message-resource).
There is no assumed provider guarantee about when webhook routing URLs are
captured. The number lifecycle token is checked, then the entire one-second
provider timestamp precision interval must fit exactly one historical allocation.
Ambiguous cutovers are refused rather than attributed to a later team. Seen
MessageSid replays use persisted receipts without repeating this lookup.

At2bd267177 the dedicated-DB/provider gate passed13 of14 tests and failed a
fixture's missing required test-principal displayName before dispatch. API/worker
checks and build did not run after the failure. The fixture is corrected in the
next checkpoint. Sender registration/account entitlement readiness is independent
of bundle approval and callback routing; absent verification remains read-only.

Public DTOs now live in @nessie/schemas (sms.ts). They expose exact final decimal quotes, same-business structured legal addresses, document type attribute metadata, and explicit operation recovery state. Provider costs remain private. Numeric mock rental/budget fields are absent from the production contract.

Routing recovery resumes the same proven Messaging Service and number membership after response loss; it never creates a second service. Registration readiness requires independently injected evidence and remains false without it. Release reconciliation retains its dispatch fence while the number still exists, checks the configured account before provider reads or deletion, and cannot revive a completed release. Resume rechecks live bundle, membership, routing and registration proof. Signed webhook forms preserve every original field and refuse duplicates, with the shared provider IP rate bucket.

Public route checkpoint: `/api/sms/directory`, `/teams/:teamId`, `/countries`, application inventory and the existing draft/save/refresh/document/address/purchase and number settings/pause/release/routing paths now invoke durable services. Partial draft and validated continuation remain separate. Team agent management is restricted to fresh management permission plus membership of the exact selected team; assignment uses Clients' existing role writer and fences. Team projections omit organisation legal documents and applications. Address recovery exposes its operation id.

Legal evidence is stored through FileService as an Attachment reference. Its generic download/thumbnail/agent read predicate first checks current canonical org management authority; uploader or published-asset shortcuts cannot bypass it. The existing API org authority and selected-team theme permission resolver are shared package functions, with API compatibility re-exports, rather than copied decisions. Migration 20261008124000 refuses pre-existing raw-key evidence instead of inventing a byte migration.

Official source checked 2026-10-08: https://www.twilio.com/docs/phone-numbers/api/availablephonenumber-resource documents country discovery and subresource_uris. This establishes offered Mobile types only, never stock or approval. https://www.twilio.com/docs/phone-numbers/regulatory/api/item-assignments documents account_sid/bundle_sid/object_sid and BV receipts. https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles documents callback AccountSID/BundleSID/Status; application callbacks still require authoritative reads before state transitions.

Verification at a249acb77 on Minis: focused ESLint passed; Turbo test:sms passed 23 tests, zero skips, with dedicated migrated sms_sol_20261008 PostgreSQL. API/worker typecheck and worker build remain pending at this checkpoint; newer route/evidence work has not yet passed its gate.

The actual API evaluation seam is `api/test/sms-api-fixture.ts --serve`, with
explicit fixture API/admin ports and the dedicated migrated test database. It
uses buildApp, registered sessions, normal authorization, durable services and
PostgreSQL; only fixed-host Twilio transport is injected. Ephemeral browser auth
metadata and uploaded bytes live under ~/.nessie/testing/sms-production-sol,
outside the checkout. It never sends real provider requests. The API test:sms
Turbo task exercises configured-but-unquoted management, live local permission
revocation, draft/save validation and exact signed webhook form fields.

Initial country discovery returns offered Mobile countries without worldwide
regulation reads. `/api/sms/countries/:country` verifies selected-country live
requirements and returns the shared eligibility DTO. Unknown remains unknown.
Org directory excludes responsible-agent details; selected-team reads resolve
only that team's name. SMS responsible-agent replacement/clear is one shared
role-writer transaction under number then endpoint locks, advances the number
revision and rejects stale revisions, including on_request assignments.

The a249 worker closure failed before build because the installed exact-pinned
private Deep packages had source but no prepared dist after offline installation.
Their official pinned TypeScript build configuration now prepares identity,
memory and agent correctly on Minis. No package sources or exports were changed.

Legal submission is a durable operation: explicit notification email, end user,
bundle, supporting documents, assignments, compliant evaluation, then pending
review. Every mutation has a persisted claim and exact account/resource receipt;
response loss reconciles the same resource before advancing. Missing results
never authorize another uncertain create. Submission state survives reload.
Validated /save checks complete same-business document groups. Existing-business
drafts prefill only declared fields; expired approval renewal remains unsupported.

Supporting-document file necessity is unknown where provider metadata does not
declare it. Metadata-only documents are supported without inventing a file rule;
optional JPEG/PNG/PDF bytes retain the official 5,000,000-byte limit and private
FileService ownership. Provider evaluation remains authoritative for acceptance.

Official sources rechecked 2026-10-08:
https://www.twilio.com/docs/phone-numbers/regulatory/api/end-users,
https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-documents,
https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles,
https://www.twilio.com/docs/phone-numbers/regulatory/api/evaluations,
and https://www.twilio.com/docs/phone-numbers/regulatory/api/item-assignments.
Their documented list/read resources support bounded fixed-host recovery.

https://www.twilio.com/en-us/guidelines/gb/sms,
https://www.twilio.com/en-us/guidelines/cz/sms and
https://www.twilio.com/en-us/guidelines/de/sms document supported domestic long
codes with provisioning N/A. The default registration predicate covers only these
domestic senders and verifies current account-owned number SMS capability. This
does not authorize international destinations, account geo permissions, carrier
compatibility or customer rating. Unknown countries remain unverified. Destination
enablement requires independent verified entitlement; disabling a local permission
works even when provider capability is unknown. Messaging settings use routing's
durable idempotencyKey and operation resume/reconcile contract.

The documented https://www.twilio.com/docs/messaging/api/phonenumber-resource
list establishes current Messaging Service membership. Settings changes refuse
shared or incomplete membership, including recovery, rather than changing other
senders silently. Directory service names and visible member numbers come from
current provider resources, filtered by org ownership and selected-team privacy.

Human API and worker agent replies now dispatch through the shared SMS service,
fresh legal/routing checks, terminal provider status invariant and canonical
grantor authority. Absent supported UOA financial admission refuses sends.
Regulatory refresh and signed notifications immediately fence replies on loss
of approval, with exact account/bundle authority reads. New migrations preserve
application contact and allow metadata-only legal documents.

The focused sender-readiness database fixture distinguishes documented domestic
registration from absent SMS capability, unsupported country and wrong number
binding. It makes no real provider requests or registration submissions.

Directory recovery projects the latest relevant operation, including pending
between-step submission state, and suppresses older failures after a later
success. Noncompliant evaluations persist only documented failed requirement
and invalid-field feedback as scoped application issues; no arbitrary provider
response or private commercial data is forwarded.
Submission evidence is read only at the requested revision, which is checked
again when claiming, preventing a concurrent draft from changing its snapshot.
Release requires Twilio's documented 204 completion response; any unexpected
successful HTTP status remains uncertain until an account-scoped absence read.
Routing/settings claims and reconciliation preserve an explicit paused state;
only the separately authorized unpause action may restore sending. Actual API
tests cover domestic activation followed by pause and settings modification.

Bound Clients visibility uses exact org/team stable references plus freshly
admitted UOA team roles; project anchors and local org-wide/member copies are not
authority. SMS team controls use the canonical exact selected-team resolver and
membership, with management required for writes. The focused bound database test
covers wrong-project canonical admission, absent live roles, org-wide local-copy
refusal and mismatched org bindings. This is a targeted admission correction,
not the broader pre-existing identity-copy migration.

The 06c26b7b4 Minis gate passed lint and migrations/generation, then stopped
at the selected-team resolver's incorrect subject-assertion import during the
cold API closure (31 successful tasks). The import is corrected; API tests and
worker build have not passed yet. Final-head verification uses the warmed closure.

Minis dbb3193b8 gate: focused lint, dedicated migration/generation and 23 SMS
tests passed with zero skips. API closure stopped at a missing isAdminRole import
in the shared org-authority refactor, corrected next. API tests and worker build
were not reached; newer submission/reply work still awaits verification.

The real API fixture uses the production runtime resolver and default documented
sender-registration predicate, with only provider transport replaced. Release
responses retain their durable operation id on replay, refusal and uncertainty.
Unpause also rereads the current Messaging Service inbound-routing and encoding
settings. Destination enablement rechecks the observed account/service binding
under the number lock before storing the narrowing permission.
Outbound admission refuses an empty local destination allowlist and passes the
exact allowed countries to the injected verified destination/rating boundary;
that boundary must establish destination/carrier scope without phone-prefix
guesses. No default admission is supplied while its supported authority is absent.

The authenticated API fixture issues both access and live refresh sessions through the production issuers. The webhook prototype-field case verifies the original signed field and rejects tampering before receipt persistence; arbitrary JSON object keys are not used as a persistence contract.

Bound Clients visibility uses exact externalOrgId/externalTeamId and freshly admitted UOA team roles. SMS selected-team reads require live membership and writes additionally require management; local Project, org-wide and membership copies do not authorize these paths. Org asset administration grants no team history or responsible-agent access. Other pre-existing hierarchy/profile copies remain the documented migration gap. Recovery requests use the normal JSON mutation contract, including an empty object where no action parameters are required.

Refresh and persisted-operation recovery are parameterless mutation routes: the existing admission guard admits their empty JSON body while retaining actor, origin and provider authorization. Other SMS mutations still require their declared non-empty body.

For browser fixture serving, set NESSIE_ADMIN_ORIGIN to the exact loopback admin port as well as both normal port variables; serving fails before seeding if that explicit origin is absent or mismatched. Send close followed by a newline on fixture stdin for graceful scoped cleanup on Windows SSH; SIGINT/SIGTERM use the same cleanup.

Document input/output address_sids contains only same-business local address UUID references. The directory resolves stored provider AD SIDs into those public references; provider mutation attributes retain their original AD SIDs internally. The actual API test checks public address resolution and unchanged durable provider attributes. Webhook query bindings are explicitly narrowed to strings after strict query validation.

Post-integration CI fixture correction: avatar creation and signed/upload attachment tests now provide the required strict legal-evidence provenance lookup with null results for their non-legal fixtures. Bound org-wide Clients tests use canonical org/team references and fresh UOA membership, explicitly reject local projected membership alone and revocation, and preserve local mailbox/browser assertions. These four suites join the focused API SMS gate; production permissions are unchanged.

## Ireland transport and provisioning boundary (2026-10-11)

The runtime supports explicit `TWILIO_REGION=ie1` with separate US1 provisioning
credentials; see [deployment configuration](../deployment/configuration.md#ireland-sms-and-the-global-provisioning-plane).
The provider regression `sms-provider-region.test.ts` checks regional host/key
separation, no send fallback, regional webhook-token separation, unsupported
+1/MMS refusal, no US callback on acquisition, and exact region readback before
readiness. `sms-routing-db.test.ts` retains the durable service-creation recovery
contract. These injected transports do not prove live number purchase,
registration approval, carrier delivery or production credentials.
