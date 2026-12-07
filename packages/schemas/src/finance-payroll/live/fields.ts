import { z } from 'zod'
import type { PayrollFactField, PayrollFactValues } from '../../finance-payroll-live.js'

export type Fact = PayrollFactField & { accepts(value: unknown): boolean }
type Option = NonNullable<Fact['options']>[number]
const automatic = new Set(['country','currency','gross','grossPay','payDate','payPeriod','earningsMonth','frequency','payFrequency'])
const lasting = new Set(['birthYear','birthDate','taxJurisdiction','taxCode','taxBasis','nicCategory','taxBookFiled',
  'contract','accidentGroup','pensionPercent','accidentPercent','economicActivity','occupationGroup','fs4Band'])
const employerFields = new Set(['accidentGroup','accidentPercent','groupLifePercent','employerRegime','economicActivity',
  'privateSectorAtpA','employerLevies','standardEmployerLevies','employerFunds','employerRelief','holidayFund'])
const gbHelp: Record<string,string> = {
  taxCode: 'Use the tax code on the current HMRC coding notice or P45.',
  taxBasis: 'Check the cumulative or week 1/month 1 instruction on the P45 or HMRC notice.',
  taxJurisdiction: 'Check the PAYE jurisdiction on the HMRC coding notice.',
  nicCategory: 'Use the National Insurance category letter in the employee’s payroll record.',
  employment: 'Confirm the employee is not a director for this payment.',
  payComposition: 'Confirm the employee receives only ordinary cash pay in this payment.',
  deductions: 'Confirm only PAYE and Class 1 National Insurance apply.',
  'yearToDateBeforePayment.taxYearStart': 'Enter the start of the tax year on the opening payroll record.',
  'yearToDateBeforePayment.taxablePay': 'Use the taxable pay before this payment on the payroll record or P45.',
  'yearToDateBeforePayment.taxPaid': 'Use the tax paid before this payment on the payroll record or P45.',
}
export function field(key: string, kind: Fact['kind'], description: string | undefined,
  accepts: Fact['accepts'], options?: Option[], when?: Fact['when']): Fact {
  const name = key.split('.').at(-1)!.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  const label = name[0]!.toUpperCase() + name.slice(1)
  return { key, label, help: description || gbHelp[key] || 'Check ' + label + ' in the current payroll record.',
    kind, ...(options && { options }), ...(when && { when }), required: true,
    scope: employerFields.has(key) || key.startsWith('employer') ? 'employer' : 'employee',
    validFor: lasting.has(key) ? 'untilChanged' : 'payment', accepts }
}

// Keep the original policy parser for each persisted value, including refinements and bounds.
export function schemaFields(shape: z.ZodRawShape, prefix = '', when?: Fact['when'], parentHelp?: string): Fact[] {
  return Object.entries(shape).flatMap(([name, source]): Fact[] => {
    const key = prefix + name
    if (automatic.has(key)) return []
    let schema = source
    while (schema instanceof z.ZodEffects) schema = schema.innerType()
    const help = source.description ?? parentHelp
    if (schema instanceof z.ZodObject) return schemaFields(schema.shape, key + '.', when, help)
    if (schema instanceof z.ZodDiscriminatedUnion) {
      const discriminator: string = schema.discriminator
      const variants: z.AnyZodObject[] = schema.options
      const selector = key + '.' + discriminator
      const options = variants.map(v => v.shape[discriminator].value as Option)
      return [field(selector, 'choice', help, value => options.some(v => v === value), options),
        ...variants.flatMap(v => schemaFields(Object.fromEntries(Object.entries(v.shape as z.ZodRawShape)
          .filter(([k]) => k !== discriminator)), key + '.', { key: selector, equals: v.shape[discriminator].value }, v.description ?? help))]
    }
    const options: Option[] | undefined = schema instanceof z.ZodLiteral ? [schema.value]
      : schema instanceof z.ZodEnum ? schema.options : schema instanceof z.ZodUnion
        ? schema.options.map((v: z.ZodLiteral<Option>) => v.value) : undefined
    const kind: Fact['kind'] = options ? options.length === 1 ? 'confirmation' : 'choice'
      : schema instanceof z.ZodBoolean ? 'boolean' : schema instanceof z.ZodNumber ? 'number'
      : /date|effectiveFrom|taxYearStart/i.test(name) ? 'date' : /percent|rate/i.test(name) ? 'percentage'
      : name === 'taxCode' ? 'text' : 'money'
    return [field(key, kind, help, value => source.safeParse(value).success, options, when)]
  })
}
export function activeFacts(fields: Fact[], values: PayrollFactValues) {
  return fields.filter(f => !f.when || values[f.when.key] === f.when.equals)
}

export function policyInput(base: Record<string,unknown>, fields: Fact[], values: PayrollFactValues) {
  const input = { ...base }
  for (const { key } of activeFacts(fields, values)) {
    const path = key.split('.')
    let target = input
    for (const part of path.slice(0, -1)) {
      target[part] ??= {}
      target = target[part] as Record<string,unknown>
    }
    target[path.at(-1)!] = values[key]
  }
  return input
}
