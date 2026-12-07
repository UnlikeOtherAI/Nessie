import { FinanceReportingTimezoneSchema } from './finance-reporting.js'
import { PayrollSettingsSchema } from './finance-payroll-setup.js'
import { TimeLineSourceSchema } from './finance-payroll-time.js'
import { z } from 'zod'
import { FinanceAmountSchema, FINANCE_CURRENCY_PRECISION, FinanceCurrencySchema,
  FinanceNonnegativeAmountSchema } from './finance-money.js'

export const PayrollCurrencySchema = FinanceCurrencySchema
export type PayrollCurrency = z.infer<typeof PayrollCurrencySchema>
export const PAYROLL_PRECISION = FINANCE_CURRENCY_PRECISION
export const PAYROLL_PEOPLE_ACTIONS = ['view', 'create', 'edit'] as const
export const PAYROLL_RUN_ACTIONS = ['view', 'create', 'edit', 'approve', 'export'] as const
const commandNames = ['employee', 'member', 'payslipName', 'terms', 'period', 'entry', 'participation', 'approve', 'finalize', 'correct', 'prepareTermCorrection', 'markPaid', 'undoPayment'] as const
const id = z.string().uuid().toLowerCase()
const date = z.string().date()
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const employeeNumber = text(64)
export const PayrollPayslipNameSchema = text(160)
const subject = z.string().min(1).max(160)
const terms = z.object({
  effectiveOn: date, jobTitle: text(150), country: z.string().regex(/^[A-Z]{2}$/), currency: PayrollCurrencySchema,
  frequency: z.enum(['weekly', 'monthly']), basePay: FinanceNonnegativeAmountSchema,
}).strict()
const period = z.object({ startOn: date, endOn: date, payOn: date, taxPayOn: date.optional(),
  currency: PayrollCurrencySchema }).strict()
const version = z.number().int().min(1).max(2147483646)
const target = { periodId: id, version }
const line = z.object({ kind: z.enum(['earning', 'deduction', 'employerLiability']), label: text(160),
  amount: FinanceAmountSchema }).strict()
const entry = z.object({ employeeId: id, lines: z.array(line).min(1).max(128), sourceReference: text(250) }).strict()

const paymentVersion = z.number().int().min(0).max(2147483646)
const paymentTarget = { ...target, paymentVersion }
export const MarkPayrollPaymentSchema = z.object({ action: z.literal('markPaid'), ...paymentTarget,
  entryIds: z.array(id).min(1).max(10000), paidOn: date, paidFrom: text(160),
  reference: text(160).optional() }).strict()
export const UndoPayrollPaymentSchema = z.object({ action: z.literal('undoPayment'), ...paymentTarget,
  batchId: id, reason: text(250) }).strict()
export const PayrollPaymentCommandSchema = z.discriminatedUnion('action', [MarkPayrollPaymentSchema, UndoPayrollPaymentSchema])
const paymentBatch = z.object({ id, entryIds: z.array(id), paidOn: date, paidFrom: text(160).nullable(),
  reference: text(160).nullable(), recordedAt: z.string().datetime().nullable(), recordedBy: z.string().nullable(),
  undone: z.boolean(), undoReason: text(250).nullable(), undoneAt: z.string().datetime().nullable(),
  undoneBy: z.string().nullable() }).strict()

const reviewedPay = z.object({ periodId: id, entryIds: z.array(id).min(1) }).strict()
export type PayrollOverlapReview = z.infer<typeof reviewedPay>
export const PayrollEntryCommandSchema = entry.extend({ action: z.literal('entry'), ...target,
  reviewedPay: reviewedPay.optional() })
export const PayrollCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('employee'), employerId: id, employeeNumber, payslipName: PayrollPayslipNameSchema, uoaSubject: subject.optional() }).strict(),
  z.object({ action: z.literal('member'), employeeId: id, expectedSubject: subject.nullable(),
    uoaSubject: subject.nullable(), reason: text(250).optional() }).strict(),
  z.object({ action: z.literal('payslipName'), employeeId: id, expectedName: PayrollPayslipNameSchema.nullable(),
    payslipName: PayrollPayslipNameSchema, reason: text(250).optional() }).strict(),
  terms.extend({ action: z.literal('terms'), employeeId: id, departmentId: id.nullable().optional(),
    replacesTermId: id.optional(), reason: text(250).optional() }),
  period.extend({ action: z.literal('period'), employerId: id, deferredFrom: z.object({ periodId: id, employeeId: id }).optional() }),
  PayrollEntryCommandSchema,
  z.object({ action: z.literal('participation'), ...target, employeeId: id, termId: id,
    excluded: z.boolean(), category: z.enum(['notOwed','later']).optional(), reviewedPay: reviewedPay.optional(), reason: text(250) }).strict(),
  z.object({ action: z.literal('approve'), ...target }).strict(),
  z.object({ action: z.literal('finalize'), ...target }).strict(),
  z.object({ action: z.literal('prepareTermCorrection'), employeeId: id, termId: id, ...target }).strict(),
  z.object({ action: z.literal('correct'), ...target, reason: text(250) }).strict(),
  MarkPayrollPaymentSchema,
  UndoPayrollPaymentSchema,
])
export type PayrollCommand = z.infer<typeof PayrollCommandSchema>
export const PayrollRequestSchema = z.object({ key: id, command: PayrollCommandSchema }).strict()
export const PayrollEmployeeSchema = z.object({ id, employerId: id.nullable(), employeeNumber,
  payslipName: PayrollPayslipNameSchema.nullable().optional(), uoaSubject: subject.nullable().optional(),
  terms: z.array(terms.extend({ id, departmentId: id.nullable().optional(), departmentName: text(160).nullable(),
    reason: text(250).nullable().optional(), replacesTermId: id.nullable().optional(),
    superseded: z.boolean().optional() })),
}).strict()
export const PayrollPeriodSchema = period.extend({ id, employerId: id.optional(), version, status: z.enum(['draft', 'approved', 'finalized']),
  correctsPeriodId: id.nullable(), reason: text(250).nullable() })
export const PayrollTermImpactSchema = z.object({
  employeeId: id, termId: id, periods: z.array(PayrollPeriodSchema.extend({ correctionId: id.nullable() })),
}).strict()
export const PayrollDatedTermsImpactSchema = z.object({
  employeeId: id, effectiveOn: date, periods: z.array(PayrollPeriodSchema),
}).strict()
const source = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('provider_import'), importId: id, row: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('staff_entered'), reviewedPay: reviewedPay.optional() }).strict(),
  z.object({ kind: z.literal('calculated'), rulesVersion: text(200),
    evidenceDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
])
export const PayrollEntrySchema = entry.extend({ lines: z.array(line.extend({
  time: TimeLineSourceSchema.optional() })).min(1).max(2048), id, termId: id,
  employeeNumber, source, gross: FinanceAmountSchema,
  net: FinanceAmountSchema, employerLiability: FinanceAmountSchema })
const reviewEntry = PayrollEntrySchema.extend({ payslipName: PayrollPayslipNameSchema.nullable().optional(),
  departmentId: id.nullable(), departmentName: text(160).nullable() })
const participant = z.object({ employeeId: id, employeeNumber,
  payslipName: PayrollPayslipNameSchema.nullable().optional(), termId: id, departmentId: id.nullable() })
export const PayrollParticipationEventSchema = participant.extend({ version, excluded: z.boolean(), category: z.enum(['notOwed','later']).optional(), reviewedPay: reviewedPay.optional(), reason: text(250) })
export const PAYROLL_REPORTING_TIMEZONE_HEADER = 'x-nessie-payroll-reporting-timezone'
export const PayrollDetailSchema = PayrollPeriodSchema.extend({
  entries: z.array(reviewEntry),
  payments: z.object({ reportingTimezone: FinanceReportingTimezoneSchema.optional(), version: paymentVersion.nullable(),
    batches: z.array(paymentBatch) }).strict(),
  overlappingPay: z.array(z.object({ employeeId: id, periodId: id, startOn: date, endOn: date,
    reserved: z.literal(true).optional(), entryId: id.optional(), adjustment: z.literal(true).optional() })).optional(),
  overlapReviews: z.array(reviewedPay.extend({ employeeId: id })).optional(),
  paperDownloads: z.array(z.object({ id, at: z.string().datetime() })).optional(),
  outstandingPeople: z.array(participant), excludedPeople: z.array(participant),
  participationHistory: z.array(PayrollParticipationEventSchema),
  staleTermEmployeeIds: z.array(id).optional(),
  regularItems: PayrollSettingsSchema.shape.regularItems,
  differencePercent: PayrollSettingsSchema.shape.differencePercent,
  differences: z.array(z.object({ employeeId: id, previousNet: FinanceAmountSchema, difference: FinanceAmountSchema,
    previousEndOn: date, added: z.array(z.string()), removed: z.array(z.string()) })),
  outsideDepartmentCount: z.number().int().nonnegative(), canApprove: z.boolean(),
  needsOtherApprover: z.boolean(), canManageApprovalSettings: z.boolean().optional() })
export const PayrollAccessSchema = z.object({ organizationId: id, teamId: id,
  peopleVisible: z.boolean(), runsVisible: z.boolean(), canExportPapers: z.boolean().optional(),
  actions: z.array(z.enum(PAYROLL_RUN_ACTIONS)), allowedCommands: z.array(z.enum(commandNames)) }).strict()
const employerChoice = z.object({ id, country: z.string(), legalName: text(160),
  nextPeriod: z.object({ startOn: date, endOn: date, payOn: date, regularPayOn: date }).nullable(),
  departments: z.array(z.object({ id, name: text(160) })),
})
export const PayrollHomeSchema = PayrollAccessSchema.extend({
  deferredPeople: z.array(z.object({ employeeId: id, employeeNumber, payslipName: PayrollPayslipNameSchema.nullable(),
    periodId: id, startOn: date, endOn: date, employerId: id, currency: PayrollCurrencySchema })).optional(),
  employers: z.array(employerChoice),
  employees: z.array(PayrollEmployeeSchema),
  periods: z.array(PayrollPeriodSchema.extend({ attention: z.enum(['approve', 'finish']).optional() })),
  filing: z.literal('unsupported'), payment: z.enum(['unsupported', 'recorded']) })
export const PayrollReceiptSchema = z.object({ key: id, id }).strict()
export type PayrollAccess = z.infer<typeof PayrollAccessSchema>
export const PayrollPayslipSchema = z.object({
  schemaVersion: z.literal(1), employeeNumber, period: PayrollPeriodSchema,
  term: terms.extend({ id }), entry: PayrollEntrySchema, basis: z.enum(['staff_entered', 'calculated', 'provider_import']),
}).strict()
// A person-facing projection. The independently verified issued snapshot keeps its existing digest.
export const PayrollPayslipViewSchema = z.object({
  employeeNumber, employer: z.string().nullable(), workerName: z.string().nullable(), jobTitle: terms.shape.jobTitle,
  startOn: date, endOn: date, payOn: date, currency: PayrollCurrencySchema,
  adjustment: z.boolean(), basis: PayrollPayslipSchema.shape.basis,
  gross: FinanceAmountSchema, net: FinanceAmountSchema, employerLiability: FinanceAmountSchema,
  lines: z.array(line),
}).strict()
export const PayrollStaffPayslipSchema = PayrollPayslipSchema.extend({ view: PayrollPayslipViewSchema })
export const PayrollOwnPayslipSchema = z.object({
  organizationId: id, teamId: id, verifiedUntil: z.string().datetime(), view: PayrollPayslipViewSchema,
}).strict()
export type PayrollPayslipView = z.infer<typeof PayrollPayslipViewSchema>
export type PayrollStaffPayslip = z.infer<typeof PayrollStaffPayslipSchema>
export const payrollPayslipFileName = ({ startOn, endOn, adjustment }: Pick<PayrollPayslipView, 'startOn' | 'endOn' | 'adjustment'>) =>
  (adjustment ? 'payslip-adjustment-' : 'payslip-') + startOn + '-to-' + endOn + '.txt'
export type PayrollPeriod = z.infer<typeof PayrollPeriodSchema>
export type PayrollLine = z.infer<typeof PayrollEntrySchema>['lines'][number]
export type PayrollPayslip = z.infer<typeof PayrollPayslipSchema>
export type PayrollHome = z.infer<typeof PayrollHomeSchema>
export type PayrollDetail = z.infer<typeof PayrollDetailSchema>
export type PayrollEntry = z.infer<typeof PayrollEntrySchema>

const requestCategory = z.enum(['name', 'tax', 'other'])
const requestDecision = z.enum(['resolved', 'declined', 'withdrawn'])
const requestText = z.string().trim().min(1).max(500).refine(
  value => /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u.test(value.replaceAll('\n', ' ')),
)
const detailRequest = z.object({
  id, category: requestCategory, correction: requestText, effectiveOn: date.nullable(),
  declineReason: requestText.nullable(),
  requestedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(), decision: requestDecision.nullable(),
}).strict()
const detailsScope = { organizationId: id, teamId: id }
export const PayrollDetailRequestSchema = z.object({ key: id, employeeId: id, category: requestCategory,
  correction: requestText, effectiveOn: date.optional(),
}).strict()
export const PayrollDetailDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('resolved') }).strict(),
  z.object({ decision: z.literal('declined'), reason: requestText }).strict(),
])
export const OwnPayrollDetailsSchema = z.object({ ...detailsScope, available: z.boolean(),
  verifiedUntil: z.string().datetime().nullable(),
  employments: z.array(z.object({ id, employeeNumber, payslipName: text(160).nullable(), employer: text(250).nullable(),
    term: terms.extend({ departmentName: text(160).nullable() }).nullable(),
    tax: z.array(z.object({ key: z.string(), label: z.string(), value: z.union([z.number(), z.boolean(), z.string()]),
      effectiveOn: date,
    }).strict()),
    requests: z.array(detailRequest),
  }).strict()),
}).strict()
export const PayrollDetailInboxSchema = z.object({ ...detailsScope,
  requests: z.array(detailRequest.extend({ employeeId: id, employeeNumber, correction: requestText.nullable() })),
  more: z.boolean(),
}).strict()
