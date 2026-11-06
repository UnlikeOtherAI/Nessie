# Managed WhatsApp in Clients

Status: **Meta provider enrollment and signup configuration created;
App Review draft not submitted; customer signup implementation in progress**.
On 5 November 2026 the user required WhatsApp registration to happen inside
Nessie, with the same customer experience and credit arrangement as Twilio SMS.
On 6 November the user explicitly selected Twilio as the WhatsApp supplier.
The existing Meta number registration is recorded in
[WhatsApp setup](../testing/whatsapp-setup.md); it does not establish a working
Clients channel or customer onboarding flow.

The [customer connection contract](../testing/managed-whatsapp-onboarding.md)
records the implemented browser handoff, selected-team custody, durable
registration and recovery. Its headless desktop/phone journey has passed against
the real local API and PostgreSQL with synthetic provider HTTP and Facebook SDK.
The staged Twilio implementation also has signed message intake and receipt
recovery. Paid sending and UOA WhatsApp billing remain unfinished, and the
provider gate remains off. Twilio will supply messaging and Meta billing while
Nessie manages customer onboarding and UOA manages team-credit charges.
No human Twilio support ticket was submitted. An earlier draft reached only
Twilio's automated assistant. The user has prohibited further outreach; follow
the [existing-number research](../testing/whatsapp-existing-numbers.md).

## The customer flow

**Home:** Clients > Channels, reusing the existing channel detail and Inbox.
**Doorway:** Add channel > WhatsApp. An eligible existing phone number also
offers the same connection flow from its detail; it does not fork that flow.

1. Choose a number the selected team already owns, or enter a number the
   customer controls. Give the channel a name; Meta supplies the public WhatsApp
   business display name during signup.
2. Open Meta's Embedded Signup to sign in, choose or create the customer's
   business portfolio and existing WhatsApp number, or create a new account,
   and grant access. Under Meta's current account model the partner's Messaging
   account ID is still returned in `waba_id`; the number does not need deleting.
   Show the number-verification code when needed. A Nessie SMS number's code
   arrives through its existing Inbox; do not replace its inbound webhook.
3. Nessie finishes provider registration and configures inbound and delivery
   callbacks. Closing or reloading the browser does not abandon that work.
4. Show the connected channel only after the server confirms the correct
   provider account, number and callbacks. Reuse Inbox for conversations and
   Outbox for individually reviewed messages.

For an existing number with multiple responders, guide the customer through
Meta's Conversation Routing review and verify actual inbound delivery. Meta
preserves existing routing and exposes no public configuration API. A shared
number and subscribed webhook alone do not prove that support replies reach
Nessie. This review is a customer consent/configuration step, not a support
ticket or an operator approval of each number.

Customers do not create a developer app, copy a token, enter provider account
IDs, or configure webhook URLs. Meta's business consent and required ownership
verification remain part of signup. Customer-specific verification, display-name
review or account restrictions must remain visible with a supported next step.

Customers use the existing UOA team-credit account. No separate customer provider
subscription or Nessie-owned credit balance is introduced.

## Provider decision

Twilio is the selected supplier. The comparison below records why the managed
partner arrangement meets the requested billing model.

Direct Meta Cloud API and Embedded Signup can provide customer onboarding,
number registration, messaging and automatic webhook subscriptions. Twilio is
an optional underlying supplier, not a WhatsApp API requirement.

Meta's [partner overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview),
checked on 6 November 2026, distinguishes the billing arrangements:

- A Tech Provider has no credit line. Its clients supply their own payment
  method and Meta bills their WhatsApp usage directly. This alone does not meet
  the user's central Nessie-billing requirement.
- A Solution Partner can extend its credit line to clients and bill their
  WhatsApp usage itself. Nessie would need this approved relationship for a
  fully direct arrangement.
- A Tech Provider can partner with an existing Solution Partner through a
  multi-partner solution and use that partner's credit line. Twilio is one
  possible supplier for this arrangement.

The [Solution Partner guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-solution-partners)
documents one app webhook, per-WABA subscription, phone registration and client
Embedded Signup. Both direct and partner-backed signup use the customer's own
Meta consent and number verification. Neither requires the Nessie operator to
approve each customer's number. App Review remains a one-time platform gate.

## Verified Twilio contract

Checked against official documentation through Playwright on 5 November 2026.
These are provider requirements; the surface and recovery design above are
Nessie's product decisions.

- [Tech Provider integration](https://www.twilio.com/docs/whatsapp/isv/tech-provider-program/integration-guide)
  requires Meta Tech Provider approval and a Twilio Partner Solution. The
  current guide calls for a **new Meta app**. The dedicated **Nessie Connect**
  app `1836481177503953` and Embedded Signup configuration `4975975682629424`
  were created in the verified business portfolio, preserving the existing
  multi-use app and number. [The setup record](../testing/whatsapp-setup.md)
  distinguishes these completed steps from the outstanding review requirements.
  The guide first requires Nessie's own company sender to use Twilio Self
  Sign-up. App Review demonstrations may use Twilio's Content Template Builder
  or WhatsApp Manager; they do not require paid Nessie transport to be activated.
  Customer signup still uses the approved partner integration, not Console
  access. Twilio creates the Partner Solution only after Meta app approval.
  On 6 November, own-company Self Sign-up completed without support or phone
  deletion: `+447863754949` is ONLINE in Twilio under Messaging account
  `4777729645846561`, while its existing IE1 SMS configuration is unchanged.
- The first sender requires **Embedded Signup V4**. The current V4-specific
  instructions require an OTP even for the first Twilio SMS-capable number;
  earlier generic wording about skipping verification must not be used as
  the implementation contract. Additional Twilio SMS-capable senders can use
  automatic verification through the Senders API. See
  [registering senders](https://www.twilio.com/docs/whatsapp/isv/register-senders).
- One Messaging account (the existing WABA ID) maps to one Twilio account or
  subaccount. Each customer business or
  brand needs its dedicated subaccount; its additional senders reuse that WABA.
  This provider relationship does not grant any cross-team visibility in Nessie.
- A Twilio-owned number must belong to the same account that registers its
  WhatsApp sender. The existing `+447863754949` SMS allocation belongs to the
  parent account; blindly creating its sender in a new child account cannot
  work. Nessie's own-company Self Sign-up can use its owning parent account.
  Customer numbers need coordinated account custody for SMS and WhatsApp;
  the current adapter does not move the SMS number or alter its IE1 routing.
- Embedded Signup uses the approved Meta application/configuration and Twilio
  Partner Solution ID. The browser returns WABA and phone-number IDs; Nessie
  separately collects the actual E.164 phone number. The partner flow uses
  Twilio APIs and does not require customer-supplied Meta access tokens.
- [Senders API v2](https://www.twilio.com/docs/whatsapp/api/senders) accepts
  JSON at `POST https://messaging.twilio.com/v2/Channels/Senders`, including
  `sender_id`, `configuration.waba_id`, profile and webhook settings. Creation
  is asynchronous and returns an `XE` sender SID. Message-status callbacks
  report messages, not registration completion; read the sender's status.
- Meta requires approved, static HTTPS origins for Embedded Signup. Nessie's
  organisation subdomains cannot be covered by a wildcard. Use an approved
  fixed connection origin with a short-lived, server-bound handoff back to the
  selected team's route; never accept arbitrary return URLs.
- Twilio's [Self Sign-up](https://www.twilio.com/docs/whatsapp/self-sign-up)
  is the own-company prerequisite, not the ISV customer onboarding path.
  Its [current account-model guide](https://www.twilio.com/docs/whatsapp/key-concepts#whatsapp-account-model-evolution-wame)
  supports selecting an existing number in v4 signup. Meta's current model
  shares the customer's WhatsApp account and creates the partner Messaging
  account; disconnecting does not free the number for another account. Legacy
  migration/PIN instructions apply only where that actual source requires them.
  UnlikeOtherAI's number settings have no Two-step verification tab. Facebook's
  human login challenge is separate and must never replace customer number
  verification. See [the source-specific routes](../testing/whatsapp-existing-numbers.md).

## Authority and recovery

Bind each durable onboarding operation to the initiating stable UOA subject,
organisation, selected team, authorized number and provider customer binding.
Recheck live membership and channel-management entitlement on every human
write. Persist product-specific provider references and encrypted credentials,
never copies of UOA profiles or membership records.

Treat the browser's signup event as progress, not authority. Accept events only
from the exact approved Facebook origins and active signup window. Verify the
result through the provider, including account/WABA/number association, before
binding an endpoint. A supplied WABA ID alone must never authorize attachment
to another customer's business. Reject replay, number changes and team drift.

Registration runs durably with a stable operation identity. On a timeout after
creation, reconcile provider resources before issuing another create. Recover
from page closure, delayed provider approval and worker restart. Never delete
a sender, number or pending operation merely to retry. Preserve existing SMS
routing and allocation. A number transfer requires coordinated provider custody,
regional configuration, dispatch credentials and financial proofs for both
channels; moving the number alone could break SMS.

Webhook intake verifies the provider signature using the owning account's
protected credential and the canonical public callback URL. Bind inbound and
status events to the immutable provider/account/sender references, enforce the
selected-team boundary, deduplicate provider events and handle reordered
receipts. Reuse Clients conversations, grants and Outbox delivery recovery.
Uncertain sending stays read-only and is never automatically dispatched again.

## Credits and message policy

UOA remains the sole authority for customer pricing, credit reservation,
settlement, funding and billing identity under the
[customer billing standard](../standards/customer-billing.md). Reuse its account,
actor assertions, entitlement checks and funding recovery. Do not reuse SMS
segment quantities or rates for WhatsApp, calculate a local markup, or persist
a second balance.

The vendored UOA protocol at `c905303c89e49754bdd203aae7f9cd98bb0cd405`
contains SMS and voice contracts but no WhatsApp quote/reserve/receipt contract.
The upstream protocol source was checked too. The required UOA-owned WhatsApp
contract and implementation must land before paid sending can be admitted;
Nessie must not invent upstream paths or edit its protected vendored package.

Enforce the provider's customer-service window and approved-template rules
server-side. An Outbox free-text draft does not override them. Template review,
exact approved wording, recipient permission, language, customer credit
authorization and channel responder grants all apply at actual dispatch.
The existing AWS template-approval adapter is separate from Twilio delivery;
an AWS approval cannot be presumed valid for a Twilio-connected WABA.

## Remaining delivery gates

The provider adapter in `packages/team-admin/src/whatsapp-provider.ts` implements
US1 customer subaccounts, Senders API v2, exact callback configuration and
read-only discovery after uncertain creation. Credentials remain server-side.
Its focused gate also exercises existing IE1 SMS routing; no number transfer or
SMS webhook mutation is part of the WhatsApp adapter. This is infrastructure,
not a completed customer connection flow or paid-send admission.

- Complete Meta Tech Provider App Review with truthful data-handling answers
  and required sending/template demonstrations. Obtain the Twilio Partner
  Solution after Meta approval and configure Embedded Signup V4 on approved
  HTTPS origins. These are one-time Nessie operator steps, not customer setup.
- The UnlikeOtherAI sender is registered ONLINE in its original parent account.
  Complete funded Nessie transport and verify actual incoming-message routing
  and dispatch; registration alone does not complete this gate.
- Add the UOA-owned WhatsApp pricing and prepaid contract, then integrate it
  through Nessie's existing billing boundary.
- Durable onboarding and protected provider bindings are implemented. Signed
  callback capture, independently verified Inbox projection, attachment intake,
  delivery receipt ordering and retained-work recovery now have focused
  PostgreSQL/HTTP coverage. Fund standing incoming-message liability before
  enabling production intake; a read-only channel still costs money to receive.
  Complete actual sending, message-policy checks, approved templates and paid
  receipts. The Facebook/Instagram webhook decoder is not a WhatsApp decoder.
- Exercise first registration, additional number, cancellation, rejected or
  delayed verification, page closure/reload, uncertain registration, revoked
  access and wrong-team attempts. Verify actual inbound, a person's Send,
  approved-template send, credit refusal/recovery and late/duplicate receipts.
- Run focused Turbo gates and the real browser entry points on desktop and
  phone. Add the gate to the focused-gates catalog and capture matching changed
  states. Synthetic provider journeys supplement real authorized delivery;
  they do not establish that production WhatsApp works.

Until these gates pass, the full WhatsApp capability and the WhatsApp part of
the [Outbox brief](2026-11-05-clients-outbox.md) remain unfinished.
