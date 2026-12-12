import { z } from 'zod'
import { PayrollComputedSchema, type PayrollComputed, type PayrollFactValues } from '../../finance-payroll-live.js'
import { activeFacts, policyInput } from './fields.js'
import { payrollPolicy } from './registry.js'
import { pence, pounds } from '../contract.js'

const refused = (reason: string, missingFields?: string[]) => ({ status: 'unsupported' as const, reason, ...(missingFields && { missingFields }) })
type Components = PayrollComputed['components']
const kinds = { tax:'tax', incomeTax:'tax', employee:'employee', employeeContribution:'employee', employeeContributions:'employee',
  employer:'employer', employerContribution:'employer', employerContributions:'employer', allowance:'information' } as const
const amount = z.string().regex(/^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,2})?$(?![\s\S])/)
const component = z.object({ code:z.string().optional(), name:z.string().optional(), kind:z.string().optional(),
  category:z.string().optional(), amount })
const euResult = z.object({ gross:amount, net:amount, incomeTax:amount,
  employeeContributions:amount, employerContributions:amount,
  components:z.union([z.array(component), z.record(z.record(amount))]) })
const gbResult = z.object({ grossPay:amount, netPay:amount, paye:amount, employeeNIC:amount, employerNIC:amount })

function normalise(raw: unknown, currency: string, policyVersion: string, country: string) {
  let components: Components
  let amounts: Pick<PayrollComputed,'gross'|'net'|'incomeTax'|'employeeContributions'|'employerContributions'>
  if (country === 'GB') {
    const r = gbResult.safeParse(raw)
    if (!r.success) return refused('invalid_policy_result')
    const { grossPay:gross, netPay:net, paye:incomeTax, employeeNIC:employeeContributions,
      employerNIC:employerContributions } = r.data
    amounts = { gross, net, incomeTax, employeeContributions, employerContributions }
    components = [{ code:'paye', kind:'tax', amount:incomeTax }, { code:'employeeNIC',kind:'employee',amount:employeeContributions },
      { code:'employerNIC',kind:'employer',amount:employerContributions }]
  } else {
    const r = euResult.safeParse(raw)
    if (!r.success) return refused('invalid_policy_result')
    const { components: source, ...totals } = r.data
    amounts = totals
    const lines = Array.isArray(source) ? source.map(s => ({ code:s.code ?? s.name,
      kind:s.kind ?? s.category, amount:s.amount }))
      : Object.entries(source).flatMap(([kind, group]) => Object.entries(group)
        .map(([code,value]) => ({ kind, code, amount:value })))
    components = []
    for (const line of lines) {
      if (!line.code || !line.kind || !Object.hasOwn(kinds,line.kind)) return refused('invalid_policy_result')
      components.push({ code:line.code,kind:kinds[line.kind as keyof typeof kinds],amount:line.amount })
    }
  }
  const { gross, net, incomeTax, employeeContributions, employerContributions } = amounts
  const sum = (kind: Components[number]['kind']) => components.filter(c => c.kind === kind).reduce((n,c) => n + pence(c.amount),0n)
  if (sum('tax') !== pence(incomeTax) || sum('employee') !== pence(employeeContributions)
    || sum('employer') !== pence(employerContributions) || pence(net) !== pence(gross) - sum('tax') - sum('employee')) {
    return refused('invalid_policy_result')
  }
  const result = PayrollComputedSchema.safeParse({ status:'calculated', currency, policyVersion, ...amounts, components,
    employerCost:pounds(pence(gross) + sum('employer')) })
  return result.success ? result.data : refused('invalid_policy_result')
}

export type PayrollPayment = { country:string; currency:string; frequency:string;
  payDate:string; startOn:string; endOn:string; gross:string }
export function computePayrollPayment(payment: PayrollPayment, facts: PayrollFactValues) {
  const { country, currency, frequency, payDate, startOn, endOn, gross } = payment
  const policy = payrollPolicy(country,payDate)
  if (!policy) return refused('unsupported_policy')
  if (policy.frequency !== 'both' && policy.frequency !== frequency) return refused('unsupported_frequency')
  const start = new Date(startOn), end = new Date(endOn)
  if (![startOn,endOn].every(d => z.string().date().safeParse(d).success) || endOn < startOn) return refused('unsupported_period')
  if (frequency === 'weekly') {
    if (end.getTime() - start.getTime() !== 6 * 86400000) return refused('unsupported_period')
  } else if (frequency === 'monthly') {
    const monthEnd = new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth() + 1,0)).toISOString().slice(0,10)
    if (start.getUTCDate() !== 1 || monthEnd !== endOn) return refused('unsupported_period')
  } else return refused('unsupported_frequency')
  const month = startOn.slice(0,7)
  if (country !== 'GB' && !policy.baseKeys.includes('earningsMonth') && month !== payDate.slice(0,7)) return refused('unsupported_period')
  const missing = activeFacts(policy.fields, facts).filter(f => facts[f.key] == null).map(f => f.key)
  if (missing.length) return refused('missing_details', missing)
  if (facts.basePayConfirmed !== true) return refused('unconfirmed_earnings')
  const known: Record<string,string> = { country,currency,frequency,payFrequency:frequency,gross,grossPay:gross,payDate,
    payPeriod:month,earningsMonth:month }
  const base = Object.fromEntries(policy.baseKeys.map(k => [k,known[k]]))
  const result = policy.calculate(policyInput(base,policy.fields.filter(f => f.key !== 'basePayConfirmed'),facts))
  if (result.status === 'unsupported') return refused(result.reason)
  if (result.policyVersion !== policy.version) return refused('invalid_policy_result')
  return normalise(result,currency,result.policyVersion,country)
}
