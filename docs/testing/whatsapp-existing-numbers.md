# Connect an existing WhatsApp number without support

Checked against Meta and Twilio documentation on 6 November 2026.

A support number can use SMS and WhatsApp together. Adding WhatsApp does not
require releasing the telephone number or replacing its SMS webhook. Twilio's
[own integration example](https://www.twilio.com/en-us/blog/developers/building-agent-twilio-conversations-eve)
explicitly supports using the same number for both channels. SMS region,
telephone-number ownership and WhatsApp account access are separate settings.

Customers who already use the WhatsApp Business Platform can connect through
Embedded Signup. A support ticket is not the ordinary onboarding path. Keep
the customer's number and business portfolio; obtain their consent, establish
the Twilio Messaging account, and verify incoming-message routing.

This is the provider contract to implement, not evidence of a completed live
Nessie connection. Paid transport, UOA settlement and provider approval remain
outstanding in the [managed WhatsApp plan](../plans/2026-11-05-managed-whatsapp.md).

## Current account model

Meta's [account model evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/),
updated 2 November, separates the customer's phone identity from each partner's
messaging and billing:

- A WhatsApp account, or WAAC, owns one business number and its profile. The
  customer owns it and may share it with more than one partner.
- A Messaging account owns templates, billing and webhook subscriptions. Its
  ID is the existing WABA ID. Standard signup creates a separate Messaging
  account for each partner.
- Adding a partner is additive. The customer can retain the previous partner
  or remove it later. Removing it is not a prerequisite for signup.

[Meta's onboarding contract](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/onboarding/)
returns the Messaging account ID in `waba_id` during the current phase. Existing
phone IDs, Graph paths and webhook subscription topics continue to work. Do not
require `primary_waac_ids`: it is not populated until the planned 2027 phase.
Coexistence with the WhatsApp Business app has different account-sharing rules.

Twilio also documents this model in its
[key concepts](https://www.twilio.com/docs/whatsapp/key-concepts#whatsapp-account-model-evolution-wame).
Its v4 signup can search for and select an existing phone number or account name.
The older instructions about moving a phone between WABAs must not override
the newer sharing contract for an account already on this model.

## Choose the route from the actual source

| Existing setup | Supported route | SMS consequence |
| --- | --- | --- |
| Direct Meta Cloud API or another partner, on the new account model | Customer selects the existing number in Embedded Signup and shares its WAAC. Signup supplies the partner Messaging account. Verify routing before claiming two-way support. | No telephone port or SMS configuration change is required by this Meta operation. |
| Legacy Business Platform account | Twilio's migration guide uses the same verified portfolio, approved source WABA, valid source payment method and number PIN disabled where applicable; create the Twilio WABA in signup. Apply only when the actual source still requires this route. | WhatsApp migration does not require changing the carrier's SMS service. |
| WhatsApp consumer or Business mobile app | Twilio's published migration route requires deleting the app account, which ends its app use. Meta documents coexistence separately; Twilio support for that flow must be established before offering it in Nessie. | This is an app-account change, not a telephone-number release. |
| WhatsApp sender already in a different Twilio account | Twilio documents sender transfer as a support-assisted operation. Do not present this exception as the route for every Meta-connected number. | A physical number transfer does not transfer its WhatsApp sender. |
| Twilio number already owned by the intended sender account | Register WhatsApp in that same account and retain its SMS configuration. | Both channels can use the number. |
| Nessie SMS number in the parent, but customer WhatsApp needs a child account | The current adapter cannot attach the parent's physical number to a child's sender. Implement coordinated account custody for both channels before offering this route. | Do not move the number and leave SMS dispatch using the old account. |

Sources: [Twilio migration](https://www.twilio.com/docs/whatsapp/migrate-numbers-and-senders),
[ISV sender registration](https://www.twilio.com/docs/whatsapp/isv/register-senders),
and [number exchange](https://www.twilio.com/docs/iam/api/subaccounts#exchange-phone-numbers-between-accounts).

## Deletion, deregistration and PINs

Deletion is not the normal way to onboard an existing API number.

Meta's [phone-number guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers#deleting-business-phone-numbers)
documents deletion in WhatsApp Manager, by a portfolio administrator, using the
number's trash icon. There is no public number-deletion API. Numbers used for
paid messages within the previous 30 days cannot be deleted. Its connected-number
PIN instructions describe the older PIN behavior; check the newer eligibility
rules rather than inventing a PIN when the tab is absent.

The separate [deregister endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration)
stops Cloud API use without deleting the number or its history. It is not a
transfer endpoint. Under the new account model, disconnecting does not make a
number available to another WAAC; share the existing account instead.

For eligible Cloud API numbers Meta has removed the number-level six-digit PIN.
The Two-step verification tab is absent for these numbers. Do not confuse that
with the human's Facebook sign-in challenge, which may use their private phone.
Neither disabling Facebook account security nor routing a customer's ownership
code to Nessie's administrator is part of customer signup.

## Two-way support requires routing verification

Twilio cautions that sharing a number between providers can misroute incoming
messages. Meta's [Conversation Routing overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/overview/)
and [setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/get-started/)
define the behavior:

1. With routing disabled, connected responders receive all inbound messages.
2. With multiple responders and routing configured, an entry point and current
   thread owner decide who receives the message. Standby copies do not authorize
   replies.
3. Signup preserves an existing routing configuration. Automatically created
   defaults do not authorize the newly connected partner to replace the old one.
4. The business must review the Service primary and relevant template/ad response
   entry points in Meta Business Suite. Configuration is UI-only; Meta provides
   no public API to save these settings. Existing threads can retain their owner.

Nessie must guide the customer to that review when needed and test an actual
incoming message before displaying two-way messaging as ready. Do not promise
that webhook subscription alone transfers incoming conversations. Retaining an
old responder requires the actual ownership and handover contract, not two
independent auto-repliers.

The [Routing Roles API](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/routing-roles/)
can read the calling app owner's business roles. It does not list other partners
or identify each thread's owner. A token for Nessie's business cannot be assumed
to prove Twilio's roles. The two documented code-100 errors distinguish routing
disabled from missing object access; an arbitrary failed read is not proof that
routing is disabled.

## Preserve account custody and billing

Twilio requires a Twilio-owned number and its WhatsApp sender to belong to the
same account/subaccount. One Twilio account maps to one Messaging account, still
named `waba_id` in the API. Its
[subaccount API](https://www.twilio.com/docs/iam/api/subaccounts)
bills child usage to the parent, which supports Nessie's managed arrangement.
Customers do not need Twilio Console accounts.

Twilio documents API transfers of telephone numbers within one parent/child
hierarchy. That does not prove an uninterrupted SMS transition: configurations
may need restoring and regulatory requirements may need reapplying. An existing
Twilio WhatsApp sender does not move with the number. Nessie's current SMS
runtime and financial proofs are parent-account-bound, so this capability needs
a coordinated implementation and actual regional readback before use.

For new customer numbers, acquire the telephone number in the final customer
account from the start. For externally supplied numbers, WhatsApp ownership
verification does not require moving their telephone service to Twilio.

Meta's [Messaging account guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/messaging/)
isolates each account's billing and templates. A direct Graph integration must
specify `messaging_account_id` when its token can send through multiple accounts
on the number. The managed Twilio path must prove the exact account/sender
binding and reconcile Twilio usage to that customer. Account sharing is not
permission to charge an unrelated Messaging account.

## UnlikeOtherAI number: observed state

On 6 November, Playwright in the signed-in Mac Chrome profile confirmed:

- `+447863754949` is Connected in Meta, phone ID `1472699862594187`,
  Messaging account `2699347467168538`. Manager reports one linked WhatsApp
  account. The number settings have no Two-step verification tab.
- The physical Twilio number remains in the parent account. Its existing SMS
  service was not moved or reconfigured.
- Twilio's own-company Self Sign-up accepted the owned number despite its
  generic support warning. Facebook shared the existing UnlikeOtherAI WhatsApp
  account and created **Unlikeotherai - Twilio, Inc**, Messaging account
  `4777729645846561`. No phone deletion or new ownership code was required.
- After Finish, an independent Senders API read returned
  `XEeab52cc15aa0aa4a4184768d5063dffc`, `whatsapp:+447863754949`, **ONLINE**,
  bound to that Messaging account. This proves provider registration.
- The subsequent regional API read still returned `messagingRegion=ie1`, with
  the route's last-update date unchanged at 14 October. The IE1 telephone
  resource retained its original parent, SMS capability and POST webhook at
  `/api/comms/webhooks/sms/inbound?allocation=7f5608e4-f5c9-49cb-8b2d-7a7f65fb15ac`.

The new WhatsApp sender has no inbound or status webhook configured. Nessie's
funded transport and customer signup approval remain unfinished. ONLINE is not
evidence that the Nessie Inbox receives WhatsApp or that sending has been tested.

The one-time own-company prerequisite can use that parent account. Customer
signup uses dedicated account custody. Do not silently attach all customer
businesses to the parent's own-company Messaging account.

See [the setup receipt](whatsapp-setup.md) for the actual registration outcome.
No human support ticket was submitted. The user has prohibited further outreach;
remaining provider questions must be researched from official documentation.
