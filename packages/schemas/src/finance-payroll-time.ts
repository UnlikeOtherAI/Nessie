import { z } from 'zod'
import { FinanceNonnegativeAmountSchema, FinanceUnitPriceSchema } from './finance-money.js'

const id = z.string().uuid().toLowerCase()
const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,3})(?:\.\d{1,2})?$/)
const rate = FinanceUnitPriceSchema
const extra = z.array(z.object({ kind: label, hours: quantity }).strict()).max(12)
const hours = z
  .object({ normalHours: quantity, extraHours: extra })
  .strict()
  .refine((value) => {
    const amounts = [value.normalHours, ...value.extraHours.map((item) => item.hours)]
    return (
      amounts.reduce((total, n) => total + Math.round(Number(n) * 100), 0) <= 2400 &&
      new Set(value.extraHours.map((item) => item.kind)).size === value.extraHours.length
    )
  })
export const PayrollTimeHoursSchema = hours
export const PayrollTimeRatesSchema = z
  .object({
    normal: rate,
    extra: z.array(z.object({ kind: label, rate }).strict()).max(12),
  })
  .strict()
  .refine((v) => new Set(v.extra.map((x) => x.kind)).size === v.extra.length)
export const PayrollTimeLeaveSchema = z
  .object({
    days: quantity.refine((v) => Number(v) > 0 && Number(v) <= 1),
    effect: z.enum(['paid', 'unpaid']),
    amount: FinanceNonnegativeAmountSchema,
    source: label,
    entitlementDays: quantity.nullable(),
    reason: label.nullable(),
  })
  .strict()
  .refine((v) => v.effect !== 'unpaid' || Number(v.amount) === 0)
export type TimeHours = z.infer<typeof hours>
export type TimeLeave = z.infer<typeof PayrollTimeLeaveSchema>
export type TimeRates = z.infer<typeof PayrollTimeRatesSchema>
const target = { periodId: id, employeeId: id, version: z.number().int().positive() }
const date = z.string().date()
const own = z.object({ ...target, date, action: z.literal('hours'), hours }).strict()
const confirm = z.object({ ...target, action: z.literal('confirm') }).strict()
export const OwnPayrollTimeCommand = z.discriminatedUnion('action', [own, confirm])
export const PayrollTimeCommand = z.discriminatedUnion('action', [
  own,
  confirm,
  z
    .object({ ...target, action: z.literal('day'), date, hours, leave: PayrollTimeLeaveSchema.nullable() })
    .strict(),
  z.object({ ...target, action: z.literal('rates'), termId: id, rates: PayrollTimeRatesSchema }).strict(),
  z.object({ ...target, action: z.literal('prepare') }).strict(),
])
export type TimeCommand = z.infer<typeof PayrollTimeCommand>
export const PayrollTimeRequest = z.object({ key: id, command: PayrollTimeCommand }).strict()
export const PayrollTimeQuery = z
  .object({ period: id.optional(), person: id.optional(), department: id.optional() })
  .strict()
export const TimeLineSourceSchema = z
  .object({
    revisionId: id,
    termId: id,
    date,
    unit: z.enum(['hour', 'day']),
    quantity,
    rate: rate.nullable(),
    category: label,
    providerReference: label.nullable(),
  })
  .strict()
export type TimeLineSource = z.infer<typeof TimeLineSourceSchema>
const period = z.object({ id, startOn: date, endOn: date })
const day = z.object({
  date,
  termId: id,
  hours,
  leave: PayrollTimeLeaveSchema.nullable(),
  state: z.enum(['entered', 'confirmed', 'approved']),
  changedAt: z.string().datetime(),
})
export const PayrollTimePageSchema = z.object({
  organizationId: id,
  teamId: id,
  periods: z.array(period),
  period: period
    .extend({
      currency: z.string(),
      version: z.number(),
      locked: z.boolean(),
    })
    .nullable(),
  manager: z.boolean(),
  own: z.boolean(),
  people: z.array(
    z.object({
      id,
      number: z.string(),
      terms: z.array(z.object({ id, effectiveOn: date, until: date.nullable().optional(),
        rates: PayrollTimeRatesSchema.nullable() })),
      days: z.array(day),
    }),
  ),
})
export type TimePage = z.infer<typeof PayrollTimePageSchema>
