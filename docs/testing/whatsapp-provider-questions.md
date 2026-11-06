# Twilio support draft

Status: prepared, not sent. No credentials are included.

Subject: ISV WhatsApp billing evidence and registration beside existing IE1 SMS

We are integrating Twilio WhatsApp into Nessie so customers complete Embedded
Signup themselves and Nessie bills their usage from prepaid credits. We need
two provider contracts confirmed before admitting production traffic.

1. What supported API provides the complete final cost for an individual
   WhatsApp Message SID, including Twilio handling/failed-processing fees,
   Meta template/service/AI-provider fees, free allowances, volume discounts
   and late adjustments? Does the Message resource's `price` include every
   applicable component? If not, how should an ISV reconcile all components
   to individual customer dispatches? We see separate WhatsApp categories in
   Usage Records; we cannot treat missing or aggregate-only fees as zero.

2. Our existing Twilio number +447863754949 belongs to the parent account
   and has working IE1 SMS. It is also registered directly with Meta under
   WABA 2699347467168538, phone-number ID 1472699862594187. We need to connect
   it to managed Twilio WhatsApp while preserving SMS ownership, callbacks
   and regional routing. The ISV sender guide requires a Twilio-owned number
   to belong to the sender's account/subaccount. What supported partner or
   migration path handles this case? Can our own WABA use the parent account
   while customer WABAs use dedicated subaccounts, without changing IE1 SMS?
   How should existing Nessie SMS customers connect their purchased numbers
   self-service without losing incoming SMS during an account transfer?

References:

- [WhatsApp ISV sender registration](https://www.twilio.com/docs/whatsapp/isv/register-senders)
- [WhatsApp billing FAQ](https://www.twilio.com/docs/whatsapp/best-practices-and-faqs)
- [Usage Records](https://www.twilio.com/docs/usage/api/usage-record)
