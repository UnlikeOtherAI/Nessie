# WhatsApp fee evidence before activation

Checked against primary provider documentation on 6 November 2026.

## Supplier decision

On 6 November 2026 the user selected Twilio for WhatsApp, with the same managed
setup and team-credit arrangement as Nessie's phone numbers. The direct Meta
comparison below explains the alternative; it is not an outstanding supplier
decision or an application Nessie is pursuing.

Meta's [partner overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview)
states that Tech Providers have no credit line: each client adds a payment
method and Meta bills that client. A Solution Partner can extend its own credit
line and invoice clients for usage. A multi-partner solution can instead use an
existing Solution Partner's credit line. Twilio is one possible partner.

The [credit-line contract](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/share-and-revoke-credit-lines/)
makes the Solution Partner liable for all spend on its shared line. It provides
APIs for sharing, attachment, readback and revocation. Readback compares the
allocation's receiving credential to the WABA's primary funding ID. A billing
line cannot be changed after attachment to a messaging account, and revocation
can affect multiple accounts belonging to that customer's business. Provider
funding therefore needs canonical UOA custody and verified boundaries before
attachment; an access token or successful message is not proof of billing setup.

## Twilio implementation

Twilio's [pricing page](https://www.twilio.com/en-us/whatsapp/pricing) separates
its message-handling fee from Meta's charges. The
[current cost guide](https://help.twilio.com/articles/360037672734-How-Much-Does-it-Cost-to-Send-and-Receive-WhatsApp-Messages-with-Twilio-)
also describes service-message and AI-provider charges. A fixed SMS segment
price cannot represent this liability.

Twilio's [WhatsApp FAQ](https://www.twilio.com/docs/whatsapp/best-practices-and-faqs)
names the invoice, Console Insights and Usage API as authoritative billable
usage. The [Usage API](https://www.twilio.com/docs/usage/api/usage-record)
has separate WhatsApp template/service and messaging usage categories. Its
aggregates are not a Message-SID-bound final receipt. The Message API's `price`
description does not establish whether all of those components are included.
Do not assume it represents the complete cost, and do not interpret a missing
component as zero.

Before the UOA WhatsApp settlement contract is implemented, establish the
supported source for a complete final charge, including free allowances,
discounts and late adjustments, and its binding to the exact customer account
and dispatch. UOA must own the quote, prepaid reservation, fee evidence and
settlement. Nessie must not add its own price table, balance, exchange rate or
financial fallback while this is unresolved.

Incoming messages also incur provider fees. Production sender registration
must have funded standing inbound liability; setting its endpoint read-only
does not prevent incoming charges. Keep admission disabled until that funding,
outgoing admission and complete settlement have passed real provider checks.
