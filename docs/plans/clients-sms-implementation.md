# Clients SMS: implementation handoff

Status: Admin and backend implemented; scoped local verification passed.
Live purchases and outbound sending await the verified UOA customer quotation,
rating and destination-admission contract. Tariff administration and payment
collection remain deferred by the user.

The user explicitly requested Sol orchestration for the real implementation.
The reviewed interface and its semantics are the starting point, not a separate
product to replace. Sources, limits and test cases are maintained in:

- [Provider contract](../testing/clients-sms-provider-contract.md)
- [UI evaluation](../testing/clients-sms-ui-evaluation.md)
- [Executed UI review](../testing/clients-sms-review-record.md)

## Product boundaries

Organisation Admin has Phone numbers, with Numbers and Applications. There is
no Our businesses page. The Add number modal asks country first, then selects
or confirms the legal business. A sole business is selected automatically;
no business starts its details in the application. A matching applicable
approval goes to inventory. Existing pending/draft applications resume, rather
than duplicate. Evidence lives in applications, with compatible same-business
document reuse. A country approval is not approval in every country.

The organisation allocates the number to a team. The selected team assigns its
responsible agent. Existing Clients channels, readers, composers, takeover and
agent-reply controls carry SMS. Team history stays private after reallocation.
Legal-business evidence is product data; UOA retains sole authority over human
identity, organisation/team membership and hierarchy. Do not persist a second
SSO profile or hierarchy.

Only SMS-capable mobile numbers are offered. No local/landline, toll-free,
alphanumeric or other sender substitution. Country inventory, business
eligibility, regulatory approval, acquisition and messaging readiness are
separate facts. All provider behaviour must be checked against current official
Twilio documentation, with the source ledger updated alongside code.

## Where a person reaches it

- **Admin › Phone numbers** — its own row in the Admin menu for organisation
  owners and admins (`/admin/phone-numbers`): Numbers and Applications, Add
  number (`/new`), each application and each number, where the number is
  named, allocated to a team, paused or released.
- **Admin › People › Teams › a team › Phone numbers** — the selected team's
  numbers (`?tab=phoneNumbers`), each opening the responsible agent, automatic
  replies and prepaid consent (`/admin/teams/:teamId/phone-numbers/:id`).
- **Clients › Add channel › SMS** — the in-context doorway from the Clients
  catalogue to Phone numbers, for the people who can open it.
- **Clients inbox** — SMS conversations, readers and composers once a number is
  allocated to the selected team.

A server without the five SMS provider settings shows one explanation on every
one of these instead, naming the settings and who adds them; see
[the evaluation's inventory](../testing/clients-sms-ui-evaluation.md#surfaces-doorways-and-the-unconfigured-server--11-october-2026)
and [Clients SMS runtime](../deployment/configuration.md#clients-sms-runtime).

## Production work

1. Establish the shared domain contracts and durable organisation-owned legal
   business/application/document/number state. Refactor the mock-only Admin DTOs
   onto shared schemas where the API and UI both use them. Use existing storage,
   secret protection, authorization, audit and migration standards. Protect
   document bytes, validate type/size and evidence ownership, and keep durable
   storage outside disposable checkouts.
2. Implement an injected Twilio adapter for requirements and document types,
   end users, supporting documents, bundles, evaluation, submission, status
   refresh/callback reconciliation, mobile inventory and final pricing quotes.
   Build metadata-driven forms from verified requirements; mock country tables
   must not become the production regulatory authority.
3. Acquire and release exact numbers through durable operations. Enforce
   current eligibility and quote acceptance, permission checks and concurrency.
   Repeated requests and uncertain provider outcomes must not cause duplicate
   purchases, substitute numbers or falsely report release. Configure routing
   and service membership separately so failed setup can resume without buying
   again. Scope service-level settings explicitly to their affected numbers.
4. Implement team allocation and responsible-agent management using existing
   Clients endpoint/agent authority. Reallocation clears the old responsibility
   and automatic replies, fences in-flight sends and preserves old-team history.
5. Integrate inbound SMS, delivery status and outbound human/agent replies into
   the existing Clients store and send lifecycle. Authenticate callbacks before
   enqueueing; deduplicate deliveries; enforce number/account ownership,
   selected-team access, opt-out, destination permission, readiness, pause,
   takeover, grantor freshness and existing agent limits. Uncertain sends are
   reconciled, never blindly retried. Use structured provider codes, not text
   matching of customer intent.
6. Wire the reviewed UI to real endpoints, with capability/configuration gates,
   meaningful unavailable/pending/failure states and all seven locales. Keep
   mock data isolated in its existing review harness. Do not add billing pages,
   business pages, a parallel inbox or cross-section shortcuts.

## Pricing and external verification

Customers see final prices only: the monthly charge for each number, SMS rates
and their actual currency. Provider cost and the internal commercial formula in
the provider contract never appear in browser payloads, translations, markup,
help copy or customer error details. Number prices vary by numbering country;
SMS prices vary by destination/carrier and applicable direction/type. Provider
credentials remain server-side. Customer rating, tariff and currency policy
belong to UOA under [customer billing](../standards/customer-billing.md).
Nessie must not create another pricing/billing authority or locally derive
customer money from provider cost. A final quote needs a verified UOA contract;
an absent contract is an explicit integration dependency, never a local fallback
or an invented endpoint. Currency conversion must use UOA's established policy.

The 8 October request to add pricing and prepaid text costs to UOA supersedes
the earlier payment-collection deferral. Each number has its own UOA monthly
subscription, tied to the exact accepted number operation. Only verified paid
status permits acquisition; returning from checkout is not payment proof.
Uncertain purchase and cancellation outcomes retain the same operation for
recovery. Cancellation must finish before another number can be selected.

The person completes checkout and any carrier identity verification.
`nessie_clients_sms_number_purchase` returns the checkout address.
`nessie_clients_sms_application_verification_start` is the handoff for a carrier
verification address. It currently returns `HOSTED_IDENTITY_UNAVAILABLE`
because production has no verified hosted carrier capability. After checkout,
use `nessie_clients_sms_payment_status` to read UOA's payment state.

Texts use the existing UOA prepaid team wallet. Outgoing dispatch reserves its
maximum before sending and settles against verified provider cost; incoming
funding sets aside existing team credits and does not itself authorize an agent.
The agent assignment provides that separate consent. Insufficient credit blocks
outgoing dispatch, while incoming messages remain available with unresolved
charges recorded honestly. Customer quotes preserve decimal precision and show
only final prices, with changed quotes requiring confirmation. The official UOA
SMS protocol is vendored byte-for-byte from its producer; no local alternative
pricing or payment authority is permitted. Mock data stays in the review harness.

Deployment alone does not enable paid traffic. UOA needs its provider/payment
credentials, accepted currency and route-fee evidence, and dedicated product
keys. Nessie's verified destination-permission boundary is still a separate
live-enablement prerequisite; a price quote never proves permission to send.

A generic mobile-number QR/hosted identity API is not verified. The current QR is
explicitly a mock. Offer a live handoff only when the provider adapter can return
a documented supported capability for that programme/account. Do not invent an
endpoint, scrape Console QR codes or trust browser completion as approval.
Geo-permission and Advanced Opt-Out Console-only controls retain their honest
disposition. Out-of-scope Twilio products remain as listed in the provider
contract; "all settings" does not justify fake controls.

## SMS acquisition over MCP

From **Clients › Add channel › SMS**, a person reaches **Admin › Phone
numbers**. Paired credentials use their selected team and the same
organization-admin authority as Phone numbers for acquisition. The acquisition
directory includes the organization's applications, unallocated numbers and
numbers allocated to the selected team. The team number list uses live team
membership and reports the caller's management rights.

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_read` | `nessie_clients_sms_status` | Check provider, quote and hosted verification availability. |
| `clients_read` | `nessie_clients_sms_directory` | Read businesses, applications, revisions and pending purchases. |
| `clients_read` | `nessie_clients_sms_team_numbers` | Read the selected team's allocated numbers. |
| `clients_read` | `nessie_clients_sms_countries` | List countries with SMS-capable mobile inventory. |
| `clients_read` | `nessie_clients_sms_eligibility` | Read a country's current carrier requirements. |
| `clients_read` | `nessie_clients_sms_register_lookup` | Look up an official business registration. |
| `clients_read` | `nessie_clients_sms_inventory` | Read available numbers and final customer quotes for an application. |
| `clients_write` | `nessie_clients_sms_application_start` | Start or resume a country application for a new or existing business. |
| `clients_write` | `nessie_clients_sms_application_draft` | Save incomplete business and requirement fields. |
| `clients_write` | `nessie_clients_sms_application_save` | Validate and save business and requirement fields. |
| `clients_write` | `nessie_clients_sms_application_address_create` | Create the application's legal business address. |
| `clients_write` | `nessie_clients_sms_application_document_upload` | Add regulatory evidence, with an optional base64 PDF, JPEG or PNG up to 5,000,000 decoded bytes. The browser uses the person's file picker. |
| `clients_write` | `nessie_clients_sms_application_submit` | Submit the saved application for carrier review. |
| `clients_write` | `nessie_clients_sms_application_refresh` | Update the application from the carrier's current decision. |
| `clients_write` | `nessie_clients_sms_application_cancel` | Cancel an unused application. |
| `clients_write` | `nessie_clients_sms_application_verification_start` | Request a hosted carrier verification address when supported. |
| `clients_send` | `nessie_clients_sms_number_purchase` | Open checkout for the exact number and final quote. |
| `clients_read` | `nessie_clients_sms_payment_status` | Read the current payment state and checkout address. |
| `clients_send` | `nessie_clients_sms_payment_continue` | Resume the same checkout or complete acquisition after verified payment. |
| `clients_write` | `nessie_clients_sms_payment_cancel` | Cancel checkout for the existing purchase operation. |

## Completion evidence

Use the current Clients/Meta architecture as the integration model; do not bolt
on a second messages store. Read the routed architecture, team, org-admin,
provider, Clients agent, build/migration and testing standards before editing.
Tests must exercise production services with an injected provider transport,
not only the mock UI server. Cover cross-org/team refusal, incompatible evidence,
stale revisions/quotes, duplicated and invalid callbacks, purchase/send timeout,
release failure, opt-out, takeover and responsibility changes. Prove existing
email/Meta send/read paths still work. Record exact coverage; unexecuted entries
in the broad evaluation are not passed by implication.

Build and test on Minis, in the implementer's own checkout. Run package tests
through Turbo with DATABASE_URL exported, bounded concurrency and isolated test
data. Rebuild the worker when it changes. Preserve the root's running mock
preview on API 5494/Admin 5495; choose another fixed free pair if needed. Run
headless rendered flows at 1280 and 390 px against real API/domain code with a
mock provider transport. No live phone purchase, messages, releases or real
identity-document submission are authorised as test operations.

The orchestrator reviews and integrates scoped pushed commits, audits the full
brief and verification, then opens one final PR. Required checks must pass
before merge. External entitlement/credential limitations must be explicit;
they cannot justify simulated success in production.

## Running an SMS number over MCP

Use the SMS directory to find the number and its current revision.
A paired connection works within its selected team. Organisation administrators
can edit numbers allocated to that team. Team managers can assign responders and
personal owners and manage prepaid credit. Refresh the directory before retrying
a stale revision.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_sms_number_settings_set` | `clients_write` | Change the name and description, assign an unallocated number to the selected team, or unassign it. To move a number, unassign it from its current team and assign it from the destination team. |
| `nessie_clients_sms_number_pause` | `clients_write` | Pause or resume a number. Resume checks carrier routing and sender readiness. |
| `nessie_clients_sms_number_release` | `clients_write` | Return the number to the carrier and end monthly billing. |
| `nessie_clients_sms_number_routing_set` | `clients_write` | Configure carrier routing for the team’s number. |
| `nessie_clients_sms_number_messaging_set` | `clients_write` | Set smart encoding and message validity on the carrier messaging service. |
| `nessie_clients_sms_number_destination_set` | `clients_write` | Allow or block a destination country within verified carrier permissions. |
| `nessie_clients_sms_number_operation_recover` | `clients_write` | Reconcile a submission, acquisition, legal address, routing or release using its original operation ID. Resume is available for submissions and routing. |
| `nessie_clients_sms_inbox_access` | `clients_write` | Restore the allocator’s missing initial Inbox grant, subject to any explicit access change. |
| `nessie_clients_sms_number_agent_candidates_list` | `clients_read` | List eligible responders for the number. |
| `nessie_clients_sms_number_agent_set` | `clients_write` | Set or clear the text responder. Authorizing use of prepaid SMS credit also requires `clients_send`. |
| `nessie_clients_sms_number_voice_agent_set` | `clients_write` | Set the call responder or turn calling off. |
| `nessie_clients_sms_number_owner_candidates_list` | `clients_read` | Find active team members and their UOA subjects for personal ownership. |
| `nessie_clients_sms_number_owner_set` | `clients_write` | Set or clear the number’s personal owner. Use the active team member’s UOA subject. |
| `nessie_clients_sms_number_prepaid_set` | `clients_send` | Set aside existing credits for incoming texts or authorize the responder to use prepaid credit. |
| `nessie_clients_sms_number_prepaid_get` | `clients_read` | Check credit set aside, the outgoing grant and any unsettled incoming charges. |
| `nessie_clients_sms_number_prepaid_reconcile` | `clients_send` | Reconcile outstanding incoming charges against provider receipts and settle confirmed charges. |

Use the same idempotency key to retry a write that takes one. For calls and
their prepaid admission, see [voice calling](../standards/voice-calling.md#phone-calls-over-mcp).
