# WhatsApp fee evidence before activation

Checked against primary provider documentation on 6 November 2026.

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
