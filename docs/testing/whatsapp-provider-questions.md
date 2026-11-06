# WhatsApp provider research

Status on 6 November 2026: no human support ticket submitted. The earlier draft
was entered in Twilio's automated assistant; its offer to open a ticket was not
accepted. The user has instructed Nessie not to contact anyone. This document
is a research record, not an approved message or a pending send.

## Existing-number onboarding

The Console's generic instruction to contact support is not the complete
provider contract. Twilio documents self-service onboarding from direct Meta
and other partners. Its current account-model documentation supports selecting
an existing WhatsApp number through v4 signup. Meta separates the shared phone
identity from each partner's Messaging account and billing. Deletion is not
the ordinary API-number onboarding path.

The [existing-number guide](whatsapp-existing-numbers.md) records the supported
routes, actual UnlikeOtherAI number state, UI-only routing configuration and
the separate Twilio account-custody constraint. Both SMS and WhatsApp can use
the same number. Twilio-account-to-Twilio-account sender transfer is a distinct
case; do not infer that every new Meta customer needs that operation.

## Complete usage charges

Official cost documentation still needs to establish the complete charge proof
that UOA should settle for each customer message. Do not assume that a Message
resource's `price` includes all Twilio and Meta components, or treat a missing
component as zero. Check handling and failed-processing fees, Meta categories,
service/AI-provider fees, free allowances, volume discounts and late adjustments.
Aggregate Usage Records alone do not establish per-message attribution.

Sources to reconcile:

- [WhatsApp billing FAQ](https://www.twilio.com/docs/whatsapp/best-practices-and-faqs)
- [Usage Records](https://www.twilio.com/docs/usage/api/usage-record)
- [Message resource](https://www.twilio.com/docs/messaging/api/message-resource)
- [WhatsApp pricing](https://www.twilio.com/en-us/whatsapp/pricing)

The customer-facing price, reservation and settlement remain UOA-owned. This
research does not authorize a local tariff, a second credit balance or paid
traffic before the canonical funding contract exists.
