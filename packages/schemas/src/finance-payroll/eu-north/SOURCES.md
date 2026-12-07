# 2026 domestic cash payroll

The entry point is `calculateEuNorthPayroll(input)`. Read the strict Zod objects in
`euNorthPayrollSchemas` for the required wire fields and choices. Each input represents one
ordinary payment in the stated currency. Use the tax card, payroll notification, insurer contract
and employer records effective on the pay date. Missing records make the case unsupported.
The four input specimens and boundary cases are in `payroll.test.mjs`.

All amounts are decimal strings in major currency units. A calculated result reports each withholding
and contribution under its category, including employer shares. Net is gross less income tax and
employee contributions. Gross plus employer contributions gives the cost of the stated payment.
Employer-only accrued future wages, expense reimbursements, benefits in kind, filing and remittance
are outside this calculation. An unsupported result contains only its status and reason.

## Denmark

The policy covers monthly private-sector A-rate ATP in DKK. The eSkattekort supplies the employer's
withholding percentage and this payment's available allowance, including any valid transfer. A bikort
has zero allowance. The employee must be subject to adult AM rules in 2026. Deduct employee ATP and
eligible pension before charging the 8% AM tax, then deduct the allowance before computing A-tax.
This policy uses the øre method in SKAT's payslip. Employers applying whole-krone rounding must
select a different policy. [Withholding](https://skat.dk/erhverv/ansatte-og-loen/indberet-loen-eindkomst/skat-af-ansattes-loen)
and [AM contribution](https://skat.dk/en-us/individuals/labour-market-contribution).

The ATP table has steps at 39, 78 and 117 monthly hours. The test substitutes the current ATP
share and adjusts cash gross to reproduce the published example's DKK 28,362 AM base. Its AM
and A-tax components reproduce the official DKK 2,268.96 and DKK 9,491.87. The example's car,
loan and reimbursement have no place in the admitted cash-only payment. [SKAT example](https://skat.dk/en-us/individuals/cross-border-tax-matters/first-steps/see-example-of-payslip)
and [current Danish ATP table](https://virk.dk/vejledning/atp/atp-arbejdsgiver/atp-satser/).

ATP and agreed pension shares are separate from the exact employee/pay-period allocations
for employer schemes and occupational accident cover. AUB includes employer headcount
deductions, AES varies by industry, and several schemes settle by quarter. Obtain each amount
from the employer records, including an explicit zero for an inapplicable charge. AFU is zero
for 2026. Where an allocation or agreement cost is unavailable, decline the calculation.
[Employer charges](https://businessindenmark.virk.dk/guidance/samlet-betaling-bid/sb-employer/)
and [AUB deductions](https://virk.dk/vejledning/aub/aub-arbejdsgiver/).

## Sweden

The assigned 2026 preliminary A-tax table encodes applicable local taxes and fees. The employee
receives one monthly payment of whole SEK as main wage income under column 1. Tables 29–42 cover
the fixed-amount rows up to SEK 80,000. The supported salary starts at SEK 1,000 to avoid annual
de minimis treatment and excludes retroactive assessment of earlier wages. This version covers
birth years 1960–2002 and ordinary full employer liability. It excludes reductions, special
withholding decisions, agreements requiring supplementary insurance, and occupational pensions.
[2026 withholding tables](https://www.skatteverket.se/foretag/arbetsgivare/arbetsgivaravgifterochskatteavdrag/skattetabeller.4.96cca41179bad4b1aa8a46.html)
and [2026 employer rates](https://www.skatteverket.se/privat/skatter/beloppochprocent/2026.4.1522bf3f19aea8075ba21.html).

The 31.42% employer charge rounds down to whole kronor for each rate group in the monthly
declaration. The allocated charge is the difference in that group's liability before and after
adding the employee. The input includes the group's prior whole-krona wage base.
[Skatteverket rounding decision](https://www4.skatteverket.se/rattsligvagledning/edition/2026.14/362025.html).

The data in `sweden-tables.ts` is the first tax column of Skatteverket's monthly text file
(SHA-256 `8c5abe81d774ce083fec81ceed430282e39208c8b5a7a961a4760e4875e850ce`).
Decode UTF-8 with BOM. Select records whose first three characters are `30B`, grouping on
characters 4–5. The next two seven-character fields are the inclusive limits and the next
five characters give column 1. Each table contains 481 contiguous fixed-amount entries.
The independent table 32 PDF confirms SEK 5,703 at SEK 30,000. [Source data](https://www.skatteverket.se/download/18.1522bf3f19aea8075ba5af/1765287119989/allmanna-tabeller-manad.txt)
and [table 32](https://www.skatteverket.se/download/18.1522bf3f19aea8075ba61b/1765290451072/allmanna-tabeller-manad-tabell-32.pdf).

## Finland

The policy covers a single monthly mainland private-sector TyEL payment of at least EUR 71.72 to a
non-owner within ages 18–64 throughout the month. The valid wage card carries the personal
withholding rates and income ceiling. Use earnings this employer has already paid during that
card's validity. Split current pay at the ceiling and round the combined withholding to cents.
Employee health insurance is included in withholding. [Vero wage card](https://vero.fi/en/individuals/tax-cards-and-tax-returns/tax_card/tax-rate-and-income-ceiling/),
[2026 instructions, §§6.1 and 6.4](https://www.vero.fi/contentassets/4be5ede7345a4b32a394d7a230ae807c/finnish-tax-administration_direct-online-transfer-of-2026-withholding-data-for-payments-of-wages.pdf)
and [TyEL monthly minimum](https://www.etk.fi/suomen-elakejarjestelma/elaketurva/tyoelaketurvan-kattavuus-ja-vakuuttaminen/palkansaajat/).

Employee TyEL and unemployment rates are 7.30% and 0.89%. Vero's Helsinki illustration uses
19% withholding on EUR 50,000 annual wages and identifies the combined 8.19% deduction.
Employer health insurance is 1.91%. The ordinary employer unemployment rates change from 0.31%
to 1.23% above EUR 2,509,500 of annual wages. The policy requires employer annual wages
already above EUR 1,500 including the current pay, and uses the marginal bands for this payment.
Actual employer-only TyEL, accident and group life rates come from the employer's insurer
and applicable agreement. Supply zero group life only when inapplicable. The rates apply to
the entire current cash wage and give per-payment costs rounded to cents. Employer invoice
reconciliations and payments with other insurance bases require separate handling.
[Vero 2026 contributions](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/being-an-employer/social-insurance-contributions/)
and [Vero Helsinki example](https://www.vero.fi/en/businesses-and-corporations/business-operations/foreign-business-in-finland/your-tax-handbook-in-finland/).

## Ireland

The policy covers ordinary Class A weekly earnings of at least EUR 38 from one employment.
The RPN determines the applicable PAYE credit, standard-rate band and USC exemption or allocated
standard cutoffs. Week 1 uses weekly allocations. Cumulative uses total allocations through
the tax week and the prior PAYE/USC pay and deductions, including previous employment on the RPN.
Enter the effective period totals supplied or derived from the RPN. Week 53, reduced USC,
tax refunds, emergency basis, payrolled private pensions and special schemes are unsupported.
PAYE bands round to cents. The USC calculation drops sub-cent remainders by band as
illustrated in Revenue's employer manual. Its current example on page 57 mixes the 2026 table
with arithmetic for earlier bands. Tests use the actual 2026 cutoffs and rates and separately
reproduce the published Week 1 PAYE example. [Employer manual, §§9.2–9.3](https://www.revenue.ie/en/tax-professionals/tdm/income-tax-capital-gains-tax-corporation-tax/part-42/42-04-35a.pdf),
[Week 1 PAYE example](https://www.revenue.ie/en/employing-people/paying-an-employee/methods-of-calculating-tax/week1-basis.aspx)
and [2026 USC rates](https://www.revenue.ie/en/jobs-and-pensions/usc/standard-rates-thresholds.aspx).

Employee PRSI starts above EUR 352 and uses the tapered credit through EUR 424. The employer
rate changes above EUR 552. Both rate schedules change on 1 October. The test at EUR 377
reproduces the Department's EUR 8.57 charge at 4.35% after the rounded credit. Its October
2026 computer notice retains those rates for January 2027 and identifies the separate
January increase in the employer threshold. [2026 rates](https://www.citizensinformationboard.ie/downloads/benefits_and_taxes/benefits_and_taxes_wallchart__2026.pdf),
[2026 threshold statute](https://www.irishstatutebook.ie/eli/2025/act/19/enacted/en/print)
and [Department rate notice](https://assets.gov.ie/static/documents/7a9ac225/202610019_Advance_notice_for_January_2027_CON_final_obs.docx_FINAL.pdf).

Use the effective MyFutureFund instruction from the latest payroll notification. When active,
deduct 1.5% of gross and accrue the same employer contribution. NAERSA stops contributions in
a subsequent period after the annual threshold is reached across employments. The threshold-crossing
payment attracts a contribution on the full gross. The State top-up is outside employer payroll.
[NAERSA employer instructions](https://myfuturefund.ie/employer-faq).
