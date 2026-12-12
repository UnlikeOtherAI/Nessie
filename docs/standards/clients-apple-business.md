# Apple Messages for Business

The shared Clients channel uses the brand’s Infobip account. Each installation can provision one approved pilot brand. Customers start the conversation from the brand’s website, app or Maps entry point. The team answers text in Clients → Inbox. Prepare in Outbox keeps a reply on that customer’s thread for review or scheduling. Keep a person available during the brand’s published business hours.

## Provision the brand

Register the brand with Apple, select Infobip, and complete provider testing. Confirm the approvals required for Nessie’s role before enabling the integration for customers. Apple requires approval for both providers when one MSP relies on another. [Apple service terms](https://register.apple.com/tou/bca/latest/en) · [Infobip onboarding](https://www.infobip.com/docs/apple-messages-for-business/get-started)

Set `NESSIE_APPLE_BUSINESS_INFOBIP` in the API and worker’s secret environment. Supply a JSON object with the local `organizationId` and `teamId`, Apple `businessId`, customer-facing `label`, Infobip account `host` (such as `example.api.infobip.com`), a scoped outbound `apiKey`, and an independently generated `webhookPassword` of at least 32 characters. Restart both processes after a credential change.

Configure two HTTPS notification subscriptions for this sender. Select Basic authentication in each notification profile, using the Apple business ID as username and the webhook password as password. Select JSON and the channel-specific formats below. [Notification authentication](https://www.infobip.com/docs/subscriptions/manage/authentication-settings) · [Event formats](https://www.infobip.com/docs/subscriptions/manage/event-formats)

| Subscription | Format | Nessie callback path |
| --- | --- | --- |
| Inbound | `inbound-message.apple-messages-for-business.v1.json` | `/api/comms/apple-business/events/inbound` |
| Delivery | `delivery.apple-messages-for-business.v3.json` | `/api/comms/apple-business/events/delivery` |

An organisation admin in the provisioned team opens Admin → Client tools → Channels → Add channel and connects the named brand. Check a customer-initiated exchange on a real Apple device before opening the brand to customers. Check a reviewed send, provider delivery, customer closure and a scheduled reply whose customer left.

## Transport contract

Infobip’s OpenAPI 3.272.14 (generated 1 December 2026) documents `POST /apple-mfb/1/messages`. Send one text destination with the stable Nessie send key as its provider message ID. Confirm acceptance against the exact destination and message ID. A later delivery report supplies handset delivery. A timeout or an unrecognised acceptance leaves delivery uncertain. The case-sensitive opaque Apple identifier stays scoped to the brand. [Infobip OpenAPI](https://api.infobip.com/platform/1/openapi) · [Message types](https://www.infobip.com/docs/apple-messages-for-business/message-types)

A close event blocks conventional replies. A later customer message can reopen the thread. Apple’s invitations use a separate approved template, transaction reference and explicit consent for the supplied number. This pilot supports replies to existing conversations. [Apple invitations and closure](https://register.apple.com/resources/messages/msp-rest-api/business-updates)
