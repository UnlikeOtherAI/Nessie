import { z } from 'zod'
import { PayrollInputSchema } from '../contract.js'
import { calculateUK2026 } from '../uk-payroll.js'
import { UK_PAYROLL_2026_27 } from '../uk-2026-27.js'
import { calculateEuBalticPayroll, euBalticPayrollInputSchemas } from '../eu-baltic/index.js'
import { calculateEuCentralPayroll, euCentralPayrollProfiles, type PayrollProfile } from '../eu-central/index.js'
import { parseMoney } from '../eu-central/money.js'
import { calculateEuDanubePayroll, euDanubePayrollFields, type DanubeField } from '../eu-danube/index.js'
import { calculateEuNorthPayroll, euNorthPayrollSchemas } from '../eu-north/index.js'
import { calculateEuSouthPayroll, euSouthPayrollInputSchemas } from '../eu-south/index.js'
import { calculateEuSoutheastPayroll, euSoutheastPayrollSchemas } from '../eu-southeast/index.js'
import { calculateEuWestPayroll, euWestPayrollSchemas } from '../eu-west/index.js'
import { balticFields } from './baltic.js'
import { field, schemaFields, type Fact } from './fields.js'

type Calculate = typeof calculateUK2026 | typeof calculateEuBalticPayroll | typeof calculateEuCentralPayroll
  | typeof calculateEuDanubePayroll | typeof calculateEuNorthPayroll | typeof calculateEuSouthPayroll
  | typeof calculateEuSoutheastPayroll | typeof calculateEuWestPayroll
const baseKeys = ['country','currency','gross','grossPay','payDate','payFrequency','frequency','payPeriod','earningsMonth']
type Policy = {
  country: string; version: string; from: string; through: string; fields: Fact[];
  baseKeys: string[]; frequency: 'monthly'|'weekly'|'both'; calculate: Calculate
}
const policies: Policy[] = []
function add(country: string, version: string, calculate: Calculate, fields: Fact[], keys: string[],
  from = '2026-01-01', through = '2026-12-31') {
  const earnings = field('basePayConfirmed','confirmation',
    'Check the pay and contract record. The base pay at this frequency is the full gross cash earnings for this payment.',
    value => value === true,[true])
  policies.push({ country, version, calculate, fields:[earnings,...fields],
    baseKeys: keys.filter(k => baseKeys.includes(k)),
    frequency: country === 'GB' ? 'both' : country === 'IE' ? 'weekly' : 'monthly', from, through })
}
function fromSchema(schema: z.AnyZodObject, version: string, calculate: Calculate, from?: string, through?: string) {
  add(schema.shape.country.value, version, calculate, schemaFields(schema.shape),
    Object.keys(schema.shape), from, through)
}
fromSchema(PayrollInputSchema, UK_PAYROLL_2026_27.version, calculateUK2026,
  UK_PAYROLL_2026_27.effectiveFrom, UK_PAYROLL_2026_27.effectiveThrough)
for (const country of Object.keys(euBalticPayrollInputSchemas) as (keyof typeof euBalticPayrollInputSchemas)[]) {
  add(country, country + '-2026-monthly-v1', calculateEuBalticPayroll, balticFields(country), ['country','currency','gross','payDate'])
}
const west = euWestPayrollSchemas
fromSchema(west.BE,'BE-dmfa-010-495-2026Q1-v1',calculateEuWestPayroll,undefined,'2026-03-31')
fromSchema(west.FR,'FR-general-2026-v1',calculateEuWestPayroll)
fromSchema(west.NL,'NL-white-monthly-2026-v1',calculateEuWestPayroll)
fromSchema(west.LU,'LU-principal-monthly-2026-v1',calculateEuWestPayroll)
const north = euNorthPayrollSchemas
fromSchema(north.DK,'DK-2026-ore-atp-a-v1',calculateEuNorthPayroll)
fromSchema(north.SE,'SE-2026-skvfs-2025-20-col1-v1',calculateEuNorthPayroll)
fromSchema(north.FI,'FI-2026-tyel-card-v1',calculateEuNorthPayroll)
fromSchema(north.IE,'IE-2026-class-a-weekly-v1',calculateEuNorthPayroll)
const south = euSouthPayrollInputSchemas
fromSchema(south.ES,'es-madrid-2026-01-v1',calculateEuSouthPayroll,undefined,'2026-09-09')
fromSchema(south.ES,'es-madrid-2026-09-v1',calculateEuSouthPayroll,'2026-09-10')
fromSchema(south.PT,'pt-mainland-2026-tables-i-ii-v1',calculateEuSouthPayroll)
fromSchema(south.IT,'it-household-cuaf-2026-v1',calculateEuSouthPayroll)
fromSchema(south.GR,'gr-kpk101-2026-v1',calculateEuSouthPayroll)
const southeast = euSoutheastPayrollSchemas
fromSchema(southeast.BG,'BG-2026-01-v1',calculateEuSoutheastPayroll,undefined,'2026-07-31')
fromSchema(southeast.BG,'BG-2026-08-v1',calculateEuSoutheastPayroll,'2026-08-01')
fromSchema(southeast.CY,'CY-2026-TD59-v1',calculateEuSoutheastPayroll)
fromSchema(southeast.MT,'MT-2026-FSS-v1',calculateEuSoutheastPayroll)

const centralVersions = { DE:'DE-2026-PAP-2025-11-12-TK', AT:'AT-2026-LSTR-813B-SALZBURG', CZ:'CZ-2026-STANDARD', SK:'SK-2026-STANDARD' }
for (const country of Object.keys(centralVersions) as (keyof typeof centralVersions)[]) {
  const profile: PayrollProfile = euCentralPayrollProfiles[country]
  const fields = Object.entries(profile).filter(([key]) => !baseKeys.includes(key)).map(([key, f]) => {
    if (f.type === 'literal') return field(key,'confirmation',f.description,v => v === f.value,[f.value])
    if (f.type === 'money') return field(key,'money',f.description,v => {
      const n = parseMoney(v)
      return n !== undefined && n >= parseMoney(f.minimum)! &&
        n <= parseMoney(f.maximum)! && (!f.wholeUnits || n % 100n === 0n)
    })
    if (f.type !== 'boolean') throw new Error('Unmapped Central European payroll field ' + key)
    return field(key,'boolean',f.description,v => typeof v === 'boolean')
  })
  add(country,centralVersions[country],calculateEuCentralPayroll,fields,Object.keys(profile))
}
for (const [country, profile] of Object.entries(euDanubePayrollFields)) {
  const fields = Object.entries<DanubeField>(profile).filter(([k]) => !baseKeys.includes(k)).map(([key, f]) => {
    if (!f.choices) throw new Error('Unmapped Danube payroll field ' + key)
    return field(key, f.choices.length === 1 ? 'confirmation' : 'choice', f.description,
      v => typeof v === 'string' && !!f.choices?.includes(v), [...f.choices])
  })
  add(country,country + '-ordinary-monthly-2026-v1',calculateEuDanubePayroll,fields,Object.keys(profile))
}

export function payrollPolicy(country: string, payDate: string) {
  if (!z.string().date().safeParse(payDate).success) return undefined
  const matches = policies.filter(p => p.country === country && p.from <= payDate && p.through >= payDate)
  return matches.length === 1 ? matches[0] : undefined
}
export const hasPayrollCountry = (country: string) => policies.some(p => p.country === country)
