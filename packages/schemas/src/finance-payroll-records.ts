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
const commandNames = ['employee', 'terms', 'period', 'entry', 'approve', 'finalize', 'correct'] as const
const id = z.string().uuid().toLowerCase()
const date = z.string().date()
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const employeeNumber = text(64)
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

export const PayrollEntryCommandSchema = entry.extend({ action: z.literal('entry'), ...target })
export const PayrollCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('employee'), employerId: id, employeeNumber, uoaSubject: z.string().min(1).max(160).optional() }).strict(),
  terms.extend({ action: z.literal('terms'), employeeId: id, departmentId: id.nullable().optional() }),
  period.extend({ action: z.literal('period'), employerId: id }),
  PayrollEntryCommandSchema,
  z.object({ action: z.literal('approve'), ...target }).strict(),
  z.object({ action: z.literal('finalize'), ...target }).strict(),
  z.object({ action: z.literal('correct'), ...target, reason: text(250) }).strict(),
])
export type PayrollCommand = z.infer<typeof PayrollCommandSchema>
export const PayrollRequestSchema = z.object({ key: id, command: PayrollCommandSchema }).strict()
export const PayrollEmployeeSchema = z.object({ id, employerId: id.nullable(), employeeNumber,
  terms: z.array(terms.extend({ id, departmentId: id.nullable().optional(), departmentName: text(160).nullable() })),
}).strict()
export const PayrollPeriodSchema = period.extend({ id, employerId: id.optional(), version, status: z.enum(['draft', 'approved', 'finalized']),
  correctsPeriodId: id.nullable(), reason: text(250).nullable() })
const source = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('provider_import'), importId: id, row: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal('staff_entered') }).strict(),
  z.object({ kind: z.literal('calculated'), rulesVersion: text(200),
    evidenceDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
])
export const PayrollEntrySchema = entry.extend({ lines: z.array(line.extend({
  time: TimeLineSourceSchema.optional() })).min(1).max(2048), id, termId: id,
  employeeNumber, source, gross: FinanceAmountSchema,
  net: FinanceAmountSchema, employerLiability: FinanceAmountSchema })
const reviewEntry = PayrollEntrySchema.extend({ departmentId: id.nullable(), departmentName: text(160).nullable() })
export const PayrollDetailSchema = PayrollPeriodSchema.extend({
  entries: z.array(reviewEntry),
  regularItems: PayrollSettingsSchema.shape.regularItems,
  differencePercent: PayrollSettingsSchema.shape.differencePercent,
  differences: z.array(z.object({ employeeId: id, previousNet: FinanceAmountSchema, difference: FinanceAmountSchema,
    previousEndOn: date, added: z.array(z.string()), removed: z.array(z.string()) })),
  outsideDepartmentCount: z.number().int().nonnegative(), canApprove: z.boolean() })
export const PayrollAccessSchema = z.object({ organizationId: id, teamId: id,
  peopleVisible: z.boolean(), runsVisible: z.boolean(),
  actions: z.array(z.enum(PAYROLL_RUN_ACTIONS)), allowedCommands: z.array(z.enum(commandNames)) }).strict()
const employerChoice = z.object({ id, country: z.string(), legalName: text(160),
  nextPeriod: z.object({ startOn: date, endOn: date, payOn: date, regularPayOn: date }).nullable(),
  departments: z.array(z.object({ id, name: text(160) })),
})
export const PayrollHomeSchema = PayrollAccessSchema.extend({ employers: z.array(employerChoice),
  employees: z.array(PayrollEmployeeSchema), periods: z.array(PayrollPeriodSchema),
  filing: z.literal('unsupported'), payment: z.literal('unsupported') })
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
