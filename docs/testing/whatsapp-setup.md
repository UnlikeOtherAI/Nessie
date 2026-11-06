# WhatsApp setup for the hosted Nessie app

WhatsApp preparation in the Outbox is still unavailable: registration alone
does not provide a Clients transport. The existing template-approval adapter
uses AWS End User Messaging Social; the Meta app setup below uses Cloud API.
Do not treat either as proof that Nessie can send or receive WhatsApp messages.

## Verified provider setup

On 5 November 2026, the signed-in Meta dashboard was exercised through
Playwright against Chrome on Ondrej's Mac mini, connected over SSH.

- Existing app: **Nessie**, app ID `1375615474620487`.
- Business portfolio: **Unlikeotherai**, ID `704590820221745`; Meta shows
  business verification complete.
- The existing WhatsApp use case completed its initial business selection and
  setup. Meta issued a test sender with phone-number ID `1407055375833201`
  and messaging-account ID `1594509292452124`.
- The number already assigned to the **UnlikeOtherAI** team in Clients,
  `+447863754949`, completed SMS ownership verification. The production-setup
  page shows **Registered**, phone-number ID `1472699862594187`, messaging
  account `2699347467168538`, and display name **UnlikeOtherAI**. Its existing
  SMS endpoint is `cb34fad2-e553-43ba-843c-499c74570eb5`; the selected team is
  `81d9f0e0-8bbe-43f1-a067-735bab265e0a`. SMS was not disconnected or moved.
- The missing privacy-policy setting was saved as
  `https://nessie.works/privacy` and verified after reloading the settings.
  Meta now reports all required app settings complete and enables Publish.
- The app remains unpublished. Tech Provider App Review is incomplete.
- No access token was generated, payment method added, webhook configured,
  or WhatsApp message sent. The hosted environment has no
  `NESSIE_META_*` or `NESSIE_WHATSAPP_*` settings configured.
- The verified Meta portfolio supplied a disabled website field containing
  `http://notthatcalifornia.com/` during registration. Its legal/business
  settings were not changed. Check the sender's editable public profile before
  using it; the registration result does not verify that profile's website.

The test sender is a provider resource, not a production Clients channel.
No Meta user profile, credential or browser session was copied into Nessie.

## Managed provider app configured

The follow-up setup on 5 November created a separate **Nessie Connect** Meta
app, ID `1836481177503953`, in the same verified Unlikeotherai business
portfolio. The original Nessie app and its registered number were preserved.

- The app is identified as a Tech Provider and has started **independent
  WhatsApp Tech Provider** onboarding. Business verification reads **Approved**.
  Tech Provider approval itself is not complete.
- Basic settings persisted after reload: domain `nessie.works`, category
  **Business and pages**, website `https://nessie.works/`, privacy policy
  `https://nessie.works/privacy`, terms `https://nessie.works/terms`, and deletion
  instructions at the privacy policy's verified rights/contact section.
- **Nessie WhatsApp connection**, configuration ID `4975975682629424`, was
  created with **WhatsApp Embedded Signup**, WhatsApp Cloud API and Marketing
  Messages API for WhatsApp. It selects a system-user token with the default
  60-day expiry, WhatsApp accounts only, and exactly
  `whatsapp_business_management` and `whatsapp_business_messaging`.
  Creating this configuration did not generate an access token.
- Facebook Login for Business settings persisted after reload: client OAuth,
  web OAuth, embedded-browser OAuth and JavaScript SDK enabled; HTTPS and
  strict redirect matching enabled. The exact redirect URI and SDK origin are
  `https://nessie.works/`, with no wildcard organisation domains.
- App Review draft `1836483680837036` contains the messaging and account
  management use descriptions. It also has a reviewer-instructions draft
  distinguishing UOA account authentication from Meta business-asset consent.
  The actual App Review page reads **Not submitted**, and Submit is disabled.
  The onboarding overview's **In review** badge does not establish submission.
- Required permission API tests each show **0 of 1**. Sending/receiving and
  template-creation recordings have not been made or uploaded.
- On 6 November the user confirmed **UnlikeOtherAI s.r.o., Czechia** as the
  responsible entity and described it as a brand-new company. The declaration
  now names that entity and Czech Republic, with no past national-security
  disclosures. Processor access is marked Yes; the processor-country inventory
  remains unconfirmed. On 6 November the user confirmed all four authority-request
  procedures: legality review, challenging unlawful requests, minimizing
  disclosure and documenting requests/responses. All four were selected in
  Meta's data-handling form and checked again after a full reload. None of the
  above and the prohibition-on-answering option remain unselected. The request
  has not been submitted.
  The published policy is labelled draft and also still describes
  old durable identity mirrors; reconcile it with the current identity standard
  before treating it as an accurate account of the integration.
- Meta's icon upload returns HTTP 200 with error `1357032`, **Something went
  wrong**. Both the existing 512 px PNG and a 1024 px rendering of the canonical
  `assets/logo/nessie-icon-dark.svg` failed. The latter also failed using an
  actual file on the Mac through Chrome's native file-selection protocol.
  The error is not evidence of a successful icon upload. The task-owned Mac
  file is `/tmp/nessie-meta-provider-1836481177503953-icon.png`.

A read-only production Twilio audit confirmed that its US1 parent account is
**active**, type **Full**, and owns the existing SMS number. The v2 sender list
with required `Channel=whatsapp` returned HTTP 200 and no senders. No subaccount
was created, number moved, callback changed or paid message sent. The Twilio
Partner Solution request follows Meta approval; it has not been submitted.

The new public Meta app/configuration IDs are operator setup evidence. They
have not been installed as unused host variables or presented as a configured
Nessie transport. No customer onboarding code or WhatsApp billing was added by
these dashboard changes.

On 6 November, Facebook Login for Business settings were saved and reloaded
with `https://api.nessie.works/` in both the allowed JavaScript SDK domains and
valid OAuth redirect URIs. The original `https://nessie.works/` remains. Client
OAuth, web OAuth, HTTPS enforcement, embedded browser OAuth, strict redirect
matching and JavaScript SDK login were checked enabled. This admits the fixed
signup origin; it does not publish the app or complete provider approval.

## Completing the managed connection

The user identified `+447972574949` as the administrator's private number,
not the production sender. `+447863754949` remains the registration and test
sender. Facebook's fresh-authentication SMS challenge was completed on
6 November; it authenticated the platform administrator, not a customer's
WhatsApp number. No access token appeared afterward and no WhatsApp test message
was sent. Customer onboarding must use each customer's own Meta login and
number verification, without another administrator approval per customer.

On 6 November, the signed-in Facebook Chrome profile was reconnected through
its native remote-debugging prompt. Twilio Console was signed out in that same
profile and reached its own password page. The Console session is still needed
for Nessie's own-company Self Sign-up prerequisite and account support. No
Twilio sender was created, source number removed, SMS callback changed or
WhatsApp test sent during that attempt. Facebook sign-in does not sign in to
Twilio; provider API credentials are not Console login credentials.

The user requires the same managed arrangement as Twilio SMS: customers connect
from Clients and spend UOA-managed team credits, while Nessie configures the
provider. On 6 November the user explicitly selected Twilio for WhatsApp.
[Managed WhatsApp](../plans/2026-11-05-managed-whatsapp.md) records
the customer flow, current provider contract, and dependencies. The
[customer connection](managed-whatsapp-onboarding.md) now has a durable
implementation and a synthetic desktop/phone journey. Production transport,
WhatsApp billing and provider approval remain outstanding.

The number above was registered directly with Meta before the managed-provider
requirement was clarified. Preserve that registration. A supported migration or
partner connection must be established before claiming it is a Twilio sender;
do not unregister it or transfer its SMS number to make a new flow pass.

Signed Twilio receipt capture, independent provider readback and Inbox projection
are implemented with synthetic HTTP and actual PostgreSQL verification. Complete
canonical funding, outgoing transport and real provider verification before
activating the signed webhook and protected credential storage in production. The current
`/api/comms/webhooks/meta` intake is for Facebook and Instagram; queuing an
unsupported WhatsApp payload
there does not deliver a WhatsApp message to the Inbox.

Meta's production-setup screen warns that an unpublished app receives only
dashboard test webhooks, including for app admins and testers. Complete the
provider's app and partner requirements before exercising production inbound,
explicit human Send, delivery receipts and uncertain-delivery recovery on an authorized test
conversation. Approved templates are required outside the customer-service
window; the existing template approval alone does not implement that send.

Provider registration and runtime verification must be recorded separately
from [the email/SMS Outbox journey](clients-outbox.md). Neither a claimed test
number nor an enabled Publish button establishes production delivery.
