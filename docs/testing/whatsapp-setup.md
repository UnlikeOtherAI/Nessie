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

## Completing the managed connection

The user requires the same managed arrangement as Twilio SMS: customers connect
from Clients and spend UOA-managed team credits, while Nessie configures the
provider. [Managed WhatsApp](../plans/2026-11-05-managed-whatsapp.md) records
the customer flow, current provider contract, and dependencies. This flow has
not been implemented or verified.

The number above was registered directly with Meta before the managed-provider
requirement was clarified. Preserve that registration. A supported migration or
partner connection must be established before claiming it is a Twilio sender;
do not unregister it or transfer its SMS number to make a new flow pass.

Implement and verify the canonical WhatsApp transport and receipt/intake path,
then configure its signed webhook and protected credential storage. The current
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
