# UK gross-to-net payroll calculation

The payroll consumer can preview one regular cash payment using `calculatePayroll` from `@nessie/schemas/finance-payroll`. Policy `gb-paye-nic-2026-27-v1` covers tax-effective pay dates from 6 April 2026 through 5 April 2027. The result gives PAYE, employee and employer Class 1 National Insurance contributions (NIC), take-home pay, employer cost and the year-to-date figures for the next calculation.

This is a machine-only library for the payroll consumer designed by Fable. The caller owns the pay run and decides which inputs are authoritative. Calling the function performs arithmetic in memory. It requires no identity, payroll database, credentials or network access and grants no authority to issue payslips, file RTI, move money or change payroll records.

## Input and result

Use the actual tax-effective date for the payment, an issued PAYE code and basis, the established NIC category and verified year-to-date pay and tax. The jurisdiction is the applicable PAYE regime. An address alone cannot establish it. The run records the bank payment date and the UK tax pay date separately. Enter the date used for PAYE in **Pay date for UK tax**. For example, a transfer made on Friday 4 September 2026 for a regular Sunday 6 September payday can use 6 September for PAYE and National Insurance. That places the payment in tax month six. A run without a recorded UK tax pay date accepts provider amounts and cannot produce a statutory preview. [HMRC employer guide, section 1.8](https://www.gov.uk/government/publications/cwg2-further-guide-to-paye-and-national-insurance-contributions/2026-to-2027-employer-further-guide-to-paye-and-national-insurance-contributions) Supply all fields explicitly. A current payment belongs in gross pay exactly once. Opening pay includes any applicable taxable pay brought forward within the tax year, before free pay. Opening tax is the actual tax paid after refunds and deduction limits.

The following Scottish employee receives £4,000 on 7 December 2026, in tax month 9. The issued code operates on a month 1 basis.

```ts
import { calculatePayroll } from '@nessie/schemas/finance-payroll'

const result = calculatePayroll({
  country: 'GB',
  currency: 'GBP',
  payDate: '2026-12-07',
  frequency: 'monthly',
  taxJurisdiction: 'Scotland',
  taxCode: 'S1257L',
  taxBasis: 'week1Month1',
  nicCategory: 'A',
  employment: 'nonDirector',
  payComposition: 'ordinaryCashOnly',
  deductions: 'payeAndClass1Only',
  grossPay: '4000.00',
  yearToDateBeforePayment: {
    taxYearStart: '2026-04-06',
    taxablePay: '32000.00',
    taxPaid: '4512.00',
  },
})
```

The result has status `calculated`, period 9 and the version shown above. PAYE is £677.87, employee NIC £236.16 and net pay £3,085.97. Employer NIC is £537.45, bringing employer cost to £4,537.45 before employer-level reliefs. Updated taxable pay is £36,000 and tax paid is £5,189.87. The consumer can pass the returned `yearToDate` as the next payment’s `yearToDateBeforePayment` after the payment is accepted. Retain the input and policy version to reproduce an accepted result. A preview or retry must never advance the opening balance.

All exchanged monetary values use the Finance decimal-string convention, with one explicit currency for the entire calculation. The result fields are `grossPay`, `paye`, `employeeNIC`, `employerNIC`, `netPay` and `employerCost`. Values have two decimal places. Negative PAYE means a refund, so net pay can exceed gross pay. Employer NIC contributes only to employer cost. `payeLimitApplied` identifies a payment subject to the regulatory deduction cap.

## Eligibility

- Supply a single positive ordinary cash payment to a non-director. Gross cash, taxable pay before allowances and earnings liable to NIC must coincide. There must be one normal weekly or monthly NIC earnings period, with no other payment requiring aggregation or recalculation in that period. The worker’s other deductions must be known to be zero.
- Weekly PAYE covers weeks 1–52. Monthly PAYE covers months 1–12, starting on the sixth day of each month. The basis is either `cumulative` or `week1Month1`. Supply the basis separately from the code, including for emergency W1, M1 or X codes.
- Set `taxJurisdiction` to `England`, `NorthernIreland`, `Wales` or `Scotland`. Welsh codes use C, Scottish codes use S. Unprefixed NT applies across the UK. Accepted code bodies are 0T, a positive one-to-six-digit allowance followed by L, M, N or T, K followed by a positive one-to-six-digit number, BR, D0 or D1. Scottish codes also support SD2 and SD3. Code numbers represent the notice already issued, including adjustments for allowance taper where applicable.
- NIC uses the supplied letter A, B, C, D, E, F, H, I, J, K, L, M, N, S, V or Z and the exact percentage method. Category eligibility and any supporting evidence for deferment, reduced rate or relief are the caller’s responsibility.
- Other years, countries, currencies, fortnightly/four-weekly or irregular pay, week 53, directors, multiple payments or aggregated employments, special leaver payments, category transitions within a period, benefits, salary sacrifice, statutory payment processing, pensions, loans, attachments and voluntary deductions are outside this policy. Employer-level relief, payroll reporting and remittance are separate operations.

If eligibility is unknown, the consumer must ask for the missing payroll facts or mark the payment unsupported. Passing the three eligibility literals asserts that those facts have been checked. For example a director input returns `{ status: 'unsupported', reason: 'unsupported_employment' }`. Refusals carry no partial amounts. The consumer should branch on the reason and request the relevant correction. Unknown fields, invalid dates, numeric amounts and fractional pennies fail validation. Opening balances from a different tax year, missing history and results outside the Finance amount range also refuse.

## Tables, precision and verification

PAYE uses HMRC’s computer routines. The calculator rounds the code allowance for blocks of 500, selects the tax band with unrounded taxable pay against rounded-up period thresholds, then taxes whole pounds using the four-decimal threshold and threshold tax. The final liability is truncated to pennies. The 50% regulatory limit uses this period’s pay and rounds down. The cumulative calculation subtracts actual prior tax and carries forward only the tax actually withheld. Week 1/month 1 operates on the current payment in isolation. [HMRC PAYE routines v24.0, sections 4–11 and appendices A–C](https://www.gov.uk/government/publications/payroll-technical-specifications-income-tax).

NIC uses period thresholds and exact earnings in pence. The calculation rounds the main and upper portions separately for each contributor. A third decimal of a pound from 0 through 5 rounds down, and 6 through 9 rounds up. Sterling arithmetic uses integers throughout. The existing invoice half-up policy would produce different results. [HMRC NIC developer guidance 2026–27 v1.1, sections 4–5 and appendix 1](https://www.gov.uk/government/publications/payroll-technical-specifications-national-insurance). [HMRC confirmed 2026–27 rates and thresholds](https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027).

The focused gate is `pnpm exec turbo run test:finance-payroll --filter=@nessie/schemas` with the usual test environment. It compares exact pennies against all 168 PAYE rows from the three 2026–27 workbooks and all 448 weekly and monthly rows from the two non-director NIC workbooks. The rest-of-UK tax rows run against both England and Northern Ireland. The fixtures retain the source sheet or category and row number. Amounts are transcribed at the workbook’s displayed penny precision. The PAYE opening figures are derived from the workbook’s closing totals less the current payment and tax. The fixtures contain public sector information licensed under the Open Government Licence v3.0. [HMRC 2026–27 payroll test data, PAYE v1.1 and NIC v1.0](https://www.gov.uk/government/publications/software-developers-payroll-test-data-2026-to-2027).

## Adding a jurisdiction or tax year

Register a country calculator with a `PayrollPolicyPeriod` containing the ISO country, currency, inclusive effective dates and immutable version. The entry point requires exactly one policy matching country and pay date. Each calculator owns its eligibility schema, calculation order, local tables, precision rules and official reference cases. Preserve older versions and introduce a new effective period when the rules change. An EU country can supply its own payroll calendar, social insurance and withholding rules through the same registration point. Only GB has a registered policy.

## Staff calculation and country details

Finance › People on payroll › Tax and insurance details shows the fields from the country rules in force on the selected date. An explicit confirmation is required for each eligibility condition. The source and effective date stay with each recorded value. Staff can leave a value unknown. Enter opening balances and payment-specific conditions for the tax-effective pay date. A later pay date requires fresh evidence for those fields.

In a draft run, preview uses the selected employee’s dated terms, the pay period, pay date and saved details. Confirm the base pay is the full gross amount for this payment. A pay change within the period, an unsupported profile or missing details prevents calculation. Use the provider’s figures when the rule does not cover the payment. A completed calculation shows employee deductions and employer costs separately. Allowances that already reduced taxable pay appear as information.

The staff HTTP contract is exported from `@nessie/schemas/finance-payroll-live`. Read and append employee details at `/api/finance/payroll/people/:workerId/country-facts`. The read takes `asOf`; the append requires the revision for its effective date, the country, rules version, source and changed fields. Saving another value for the same date keeps the earlier evidence. Every read and write checks current payroll grants inside the selected team. The staff route declines access to a person's own linked tax record pending a purpose-specific self-service identity check.

Preview and apply use `/api/finance/payroll/runs/:runId/people/:workerId/calculation/preview` and `/apply` under the same calculation path. Both require the displayed draft version. Apply also takes the preview token and a UUID retry key. The server recomputes under the run lock and checks the employee, actor, pay terms, dated evidence and calculated result before saving. The run audit records the rules version, source fact revisions and the amounts used. A change after preview requires a new preview.
