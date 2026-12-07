import { z } from 'zod'
import { FinanceAmountSchema } from './finance-money.js'

const option = z.union([z.string().max(500), z.number().finite(), z.boolean()])
const key = z.string().max(128).regex(/^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*$/)
const values = z.record(key, option.nullable()).refine(record => Object.keys(record).length <= 160)
const date = z.string().date()
const version = z.string().min(1).max(100)
const revision = z.string().regex(/^[a-f0-9]{64}$/)
const source = z.string().trim().min(1).max(250).regex(/^[^\p{Cc}\p{Cf}]+$/u)
export const PayrollFactFieldSchema = z.object({
  key, label: z.string(), help: z.string(),
  kind: z.enum(['text','date','money','number','percentage','boolean','choice','confirmation']),
  options: z.array(option).optional(), required: z.boolean(),
  when: z.object({ key, equals: option }).optional(),
  scope: z.enum(['employee','employer']), validFor: z.enum(['payment','untilChanged']),
}).strict()
export type PayrollFactField = z.infer<typeof PayrollFactFieldSchema>
export type PayrollFactValues = z.infer<typeof values>
export const PayrollCountryFactsSchema = z.object({
  asOf: date, country: z.string().length(2), policyVersion: version.nullable(),
  fields: z.array(PayrollFactFieldSchema), values, revision,
  evidence: z.record(key, z.object({ effectiveFrom: date, source }).strict()),
}).strict()
export const PayrollCountryFactsWriteSchema = z.object({
  country: z.string().length(2), policyVersion: version, effectiveFrom: date,
    source, expectedRevision: revision, values,
}).strict()
export const PayrollPreviewRequestSchema = z.object({ expectedVersion: z.number().int().positive() }).strict()
export const PayrollApplyRequestSchema = PayrollPreviewRequestSchema.extend({ previewToken: revision,
  key: z.string().uuid() })
export const PayrollCalculationUnsupportedSchema = z.object({
  status: z.literal('unsupported'), reason: z.string(), missingFields: z.array(key).optional(),
}).strict()
export const PayrollComputedSchema = z.object({
  status: z.literal('calculated'), policyVersion: version, currency: z.string().length(3),
  gross: FinanceAmountSchema, net: FinanceAmountSchema, employerCost: FinanceAmountSchema,
  incomeTax: FinanceAmountSchema, employeeContributions: FinanceAmountSchema,
    employerContributions: FinanceAmountSchema,
  components: z.array(z.object({ code: z.string().min(1).max(120), kind: z.enum(['tax','employee','employer','information']),
    amount: FinanceAmountSchema }).strict()),
}).strict()
export const PayrollPreviewSchema = z.discriminatedUnion('status', [
  PayrollComputedSchema.extend({ previewToken: revision }), PayrollCalculationUnsupportedSchema,
])
export type PayrollPreview = z.infer<typeof PayrollPreviewSchema>
export type PayrollCountryFacts = z.infer<typeof PayrollCountryFactsSchema>
export type PayrollComputed = z.infer<typeof PayrollComputedSchema>
