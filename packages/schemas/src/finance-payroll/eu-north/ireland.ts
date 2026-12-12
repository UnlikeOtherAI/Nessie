import { z } from 'zod'
import { amount, basisPoints, cents, common, min, nearest, payDate, positive, result, unsupported } from './money.js'

const weekOne = z.object({ basis: z.literal('week-1') }).strict()
const cumulative = z.object({
  basis: z.literal('cumulative'),
  priorPayePay: amount, priorUscPay: amount, priorPaye: amount, priorUsc: amount,
}).strict().describe('All 2026 pay and deductions before this payday, including earlier employments on the RPN.')
const usc = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('exempt') }).strict(),
  z.object({
    mode: z.literal('standard'), firstCutoff: amount, secondCutoff: amount, thirdCutoff: amount,
  }).strict(),
]).describe('RPN USC cutoffs through the applicable week, or for one week on week-1 basis. Standard rates only.')
export const IrelandPayrollSchema = z.object({
  ...common, country: z.literal('IE'), currency: z.literal('EUR'), payFrequency: z.literal('weekly'),
  ordinaryClassA: z.literal(true).describe('One ordinary Class A employment and contribution week, excluding schemes.'),
  regularPayWeek: z.literal(true).describe('Single normal payday in tax weeks 1–52 with no Week 53 relief or arrears.'),
  rpnEffectiveFrom: payDate, taxBasis: z.discriminatedUnion('basis', [weekOne, cumulative]),
  payeCutoff: amount.describe('RPN standard-rate cutoff for this week or cumulative through this week.'),
  taxCredit: amount.describe('RPN allocated tax credit for this week or cumulative through this week.'),
  usc,
  myFutureFund: z.enum(['contribute', 'no-contribution']).describe('Effective NAERSA payroll instruction on pay date.'),
  noPayrolledPension: z.literal(true).describe('No occupational pension, PRSA or other payroll pension.'),
}).strict()

export function ireland(input: z.infer<typeof IrelandPayrollSchema>) {
  if (input.rpnEffectiveFrom > input.payDate) return unsupported('The Revenue Payroll Notification is not effective.')
  if (input.payDate === '2026-12-31') return unsupported('Week 53 needs a separate payroll policy.')
  const gross = cents(input.gross)
  if (gross < 3800n) return unsupported('Gross is below the ordinary Class A weekly threshold.')
  const history = input.taxBasis.basis === 'cumulative' ? input.taxBasis : undefined
  const pay = gross + (history ? cents(history.priorPayePay) : 0n)
  const standard = min(pay, cents(input.payeCutoff))
  const paye = positive(basisPoints(standard, 2000n) + basisPoints(pay - standard, 4000n) - cents(input.taxCredit))
    - (history ? cents(history.priorPaye) : 0n)
  let uscDue = 0n
  if (input.usc.mode === 'standard') {
    const { firstCutoff, secondCutoff, thirdCutoff } = input.usc
    const [first, second, third] = [cents(firstCutoff), cents(secondCutoff), cents(thirdCutoff)] as const
    if (first > second || second > third) return unsupported('RPN USC cutoffs must be nondecreasing.')
    const uscPay = gross + (history ? cents(history.priorUscPay) : 0n)
    // Revenue's employer manual drops fractions of a cent in each USC band.
    uscDue = min(uscPay, first) * 50n / 10000n + positive(min(uscPay, second) - first) * 200n / 10000n
      + positive(min(uscPay, third) - second) * 300n / 10000n + positive(uscPay - third) * 800n / 10000n
  }
  uscDue -= history ? cents(history.priorUsc) : 0n
  if (paye < 0n || uscDue < 0n) return unsupported('This payment requires a cumulative refund.')
  const october = input.payDate >= '2026-10-01'
  const prsiCredit = gross > 35200n && gross <= 42400n ? 1200n - nearest(gross - 35201n, 6n) : 0n
  const employeePrsi = gross <= 35200n ? 0n : basisPoints(gross, october ? 435n : 420n) - prsiCredit
  const employerRate = (gross <= 55200n ? 900n : 1125n) + (october ? 15n : 0n)
  const pension = input.myFutureFund === 'contribute' ? basisPoints(gross, 150n) : 0n
  return result('IE-2026-class-a-weekly-v1', gross, {
    incomeTax: { paye, usc: uscDue }, employeeContributions: { prsi: employeePrsi, myFutureFund: pension },
    employerContributions: { prsi: basisPoints(gross, employerRate), myFutureFund: pension },
  })
}
