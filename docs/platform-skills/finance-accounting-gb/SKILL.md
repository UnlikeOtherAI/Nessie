---
name: finance-accounting-gb
description: Prepare UK monthly accountant working papers, sterling VAT records and Making Tax Digital reconciliation, including Northern Ireland goods when applicable. Includes employment and payroll guidance for the United Kingdom.
---

# Prepare monthly accounts for the United Kingdom

Use the legal entity, UK VAT registration, accounting basis, month and HMRC-assigned VAT period. GB is the package selector for the UK. Establish where the goods moved before classifying a Northern Ireland transaction. Rules checked 7 December 2026.

## Assemble the working papers

- **Every pack.** Include the entity, dates, currency, ledger or cashbook, sales and purchases, bank and cash reconciliation, unpaid items and an index to original invoices, receipts and credit notes. Link each journal to its source. Show missing sources, unexplained differences and any expected records held by the accountant. For limited companies include assets, liabilities and stock movements where relevant. [Company accounting records](https://www.gov.uk/running-a-limited-company/company-and-accounting-records)
- **UK VAT registration.** Build the VAT account from the digital sales and purchase records. Carry invoice number, supplier/customer, tax point, net by VAT rate, output tax, input tax claimed, adjustment reason and return period. Split zero-rated, exempt and outside-scope amounts. Tie output, input and net liability to the draft nine-box return. For cash accounting include settlement dates and part payments. Preserve the valid supplier invoice behind a claim. Normal VAT retention is at least six years. Check special schemes, including ten-year OSS records where applicable. [HMRC records](https://www.gov.uk/charge-reclaim-record-vat/keeping-vat-records) and [digital record requirements](https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat)
- **Foreign amounts.** Keep the invoice currency, original values, conversion date, rate, method and sterling values. On a full invoice for a UK supply under regulation 14(1), show the total VAT payable in sterling. Other amounts may be expressed in the invoice currency. HMRC’s public guidance also asks for sterling net and VAT by rate. Retain that breakdown for reconciliation and confirm the invoice type before flagging a defect. [HMRC invoice manual](https://www.gov.uk/hmrc-internal-manuals/vat-trader-records/vatrec5060) Use the UK market selling rate at supply or HMRC’s period rate, or document approval for another method. [HMRC currency rules](https://www.gov.uk/guidance/foreign-currency-transactions-vat-and-tour-operators)
- **Imports or Northern Ireland goods.** For postponed import VAT, reconcile customs entries and the monthly HMRC statement to the VAT account. For qualifying Northern Ireland–EU goods, keep movement country/direction, XI VAT number, EU customer VAT number and dispatch/acquisition value for the appropriate return boxes and any EC Sales List. A GB address alone establishes neither eligibility nor movement. [Import VAT](https://www.gov.uk/guidance/complete-your-vat-return-to-account-for-import-vat) and [Northern Ireland goods](https://www.gov.uk/register-for-vat/selling-or-moving-goods-between-northern-ireland-and-the-eu)

## Close and correct the period

Check the actual period and deadline in the business’s HMRC VAT account. For a standard monthly or quarterly period ending on the last day of the month, estimate one calendar month plus seven days. Keep a Saturday or Sunday deadline. For example, a period ending 31 December 2026 gives Sunday 7 February 2027. Allow time for the payment method to clear. In Finance → Compliance & registers, choose the matching period ends or add the actual dates manually for an irregular period. A person records filing outside Nessie. Ask for the HMRC receipt to verify acceptance and check the balance separately. Keep a payment reminder only for an outstanding amount. Nil returns still need filing.

Use the [VAT return guidance](https://www.gov.uk/guidance/how-to-fill-in-and-submit-your-vat-return-vat-notice-70012) to distinguish domestic reverse charges from international services and gold. On the purchase side, construction reverse charges do not add turnover to box 6. International reverse-charge services and gold do. Only qualifying Northern Ireland goods movements enter boxes 8 and 9, with acquisition VAT in box 2. The built-in working paper covers standard invoice accounting. Escalate special schemes, adjustments and recovery calculations to a VAT practitioner before relying on figures.

 Since VAT periods starting on or after 1 April 2022, VAT-registered businesses generally keep prescribed digital records and file through MTD-compatible software unless exempt. Preserve digital links, for example an imported CSV between applications. Manual rekeying of totals breaks a required digital link. Deliver the accountant's reconciled working files. A submission needs the authorised software and HMRC receipt. The UK e-invoicing roadmap targets 1 April 2029. [Deadlines](https://www.gov.uk/submit-vat-return/when-to-do-a-vat-return), [MTD notice](https://www.gov.uk/government/publications/vat-notice-70022-making-tax-digital-for-vat/vat-notice-70022-making-tax-digital-for-vat) and [HMRC roadmap](https://www.gov.uk/government/publications/vat-electronic-invoicing/e-invoicing-requirements)

For an incorrect invoice obtain the supplier's replacement or linked credit/debit note. Keep original, discovery date, affected period and signed VAT difference. For eligible prior-return errors within the time limit (normally four years), HMRC method 1 permits net errors up to £10,000, or up to £50,000 if also within 1% of box 6 for the discovery period. Larger errors and deliberate errors require separate disclosure under method 2. Flag carelessness for disclosure review even where a return adjustment is available. Keep the filed return, adjustment record and any notification receipt. [VAT Notice 700/45, sections 4–6](https://www.gov.uk/guidance/how-to-correct-vat-errors-and-make-adjustments-or-claims-vat-notice-70045)

## Review the exported evidence

Use `gb-output-vat-working-lines.json` for the issued-line side of the VAT account and `gb-sterling-conversion-evidence.csv` to review bank conversions. Verify the invoice tax point and the VAT rate source separately. A settlement-date exchange rate may differ from the tax-point rate.

For a mandated self-employed individual or landlord, prepare dated income and expenses by income source for MTD for Income Tax quarterly updates. The first cohort starts 6 April 2026 where qualifying income on the 2024–25 return exceeded £50,000. Confirm exemption status. The VAT return and these updates use different periods and measures. [HMRC Income Tax rules](https://www.gov.uk/guidance/use-making-tax-digital-for-income-tax/using-making-tax-digital-for-income-tax-for-the-first-time)

## Employment and payroll

For hiring, pay, leave, reporting or termination, check the worker’s employment jurisdiction and period. [Employment and payroll guidance](employment.md)

## Tax guides

- [Commercial and corporate tax](commercial-tax.md)
- [Personal tax and sole traders](personal-tax.md)

