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
- The missing privacy-policy setting was saved as
  `https://nessie.works/privacy` and verified after reloading the settings.
  Meta now reports all required app settings complete and enables Publish.
- The app remains unpublished. Tech Provider App Review is incomplete.
- No access token was generated, production number registered, payment method
  added, webhook configured, or message sent. The hosted environment has no
  `NESSIE_META_*` or `NESSIE_WHATSAPP_*` settings configured.

The test sender is a provider resource, not a production Clients channel.
No Meta user profile, credential or browser session was copied into Nessie.

## Completing the connection

Continue from **Connect on WhatsApp > Basic setup > Step 2. Production setup**
in the existing app. The Add phone number dialog is ready for the business's
chosen number and offers SMS or phone-call verification. Establish whether an
existing WhatsApp app or provider already uses that number before registering
it; do not remove an existing sender to advance setup.

The production number, its selected Nessie team and provider ownership must be
known before wiring a Clients endpoint. Implement and verify the canonical
WhatsApp transport and receipt/intake path, then configure its signed webhook
and protected credential storage. The current `/api/comms/webhooks/meta`
intake is for Facebook and Instagram; queuing an unsupported WhatsApp payload
there does not deliver a WhatsApp message to the Inbox.

Meta's production-setup screen warns that an unpublished app receives only
dashboard test webhooks, including for app admins and testers. Publish after
the integration is ready, then exercise real inbound, explicit human Send,
delivery receipts and uncertain-delivery recovery on an authorized test
conversation. Approved templates are required outside the customer-service
window; the existing template approval alone does not implement that send.

Provider registration and runtime verification must be recorded separately
from [the email/SMS Outbox journey](clients-outbox.md). Neither a claimed test
number nor an enabled Publish button establishes production delivery.
