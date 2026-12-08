import { PayrollTimeHoursSchema, type TimeHours, type TimeRates } from '@nessie/schemas/finance-payroll-time'
import { hoursFields, payFields, peopleFields, type ImportChoices, type Preview, type ImportField } from '@nessie/schemas/payroll-import'
import { PAYROLL_PRECISION, PayrollCommandSchema, PayrollPayslipNameSchema,
  type PayrollCurrency, type PayrollLine, type PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'
import { digest, invalid, normalizePay, payrollAmounts } from '../finance-payroll/records.js'
import { z } from 'zod'
import type { Table } from './source.js'

type Employee = { uoaSubject?: string | null; id: string; number: string; eligible: boolean; termDates: string[];
  hourlyTerms?: { id:string; start:string; currency:string; rates:TimeRates | null }[] }
export type Context = { hours?:{ start:string; end:string; occupied:Set<string> };
  employerId: string | null; country: string | null; people: Employee[];
  target: string; currency: PayrollCurrency | null; version: number }
type Planned = { row: number; number: string; employeeId?: string; uoaSubject?: string; payslipName?: string;
  day?:{ date:string; hours:TimeHours; termId:string }; lines?: PayrollLine[]; terms?: Extract<PayrollCommand, {action:'terms'}> }
const termFields = ['effective', 'job', 'country', 'currency', 'frequency', 'base'] as const
const labels: Record<string, ImportField> = { 'pay number':'number', 'employee number':'number',
  'name on payslips':'payslipName', currency:'currency',
  'pay before deductions':'gross', gross:'gross', 'income tax':'tax', 'employee insurance':'insurance',
  'employer insurance':'employer', 'pay received':'net', net:'net', 'effective date':'effective', 'job title':'job',
  date:'date', 'worked on':'date', 'normal hours':'normalHours', hours:'normalHours',
  country:'country', frequency:'frequency', 'base pay':'base' }
const moneyFields = new Set<ImportField>(['gross','tax','insurance','employer','net','earned','deducted'])
const totalLabels = new Set(['total','totals','celkem','gesamt','summe','totale','totaal'])
export function defaultTotal(table: Table) {
  const totals = table.rows.flatMap((cells, i) => cells.some(v =>
    totalLabels.has(v.trim().toLowerCase())) ? [i + 2] : [])
  if (totals.length > 1) return invalid()
  return totals[0] ?? null
}
export function guessMapping(columns: string[], people: boolean, hours = false) {
  const allowed = new Set<ImportField>(hours ? hoursFields : people ? peopleFields : payFields)
  return columns.map(column => {
    const guess = Object.hasOwn(labels, column.toLowerCase().trim()) ? labels[column.toLowerCase().trim()]! : 'ignore'
    return allowed.has(guess) ? guess : 'ignore'
  })
}

const newEmployeePlaceholder = '00000000-0000-4000-8000-000000000000'
export function planImport(table: Table, choices: ImportChoices, context: Context) {
  const { mapping, decisions, total } = choices
  const hours = context.hours, people = context.target === 'people'
  const allowed = new Set<ImportField>(hours ? hoursFields : people ? peopleFields : payFields)
  if (!people && decisions.some(d => d.uoaSubject || d.payslipName !== undefined)) return invalid()
  if (mapping.length !== table.columns.length || mapping.some(f => !allowed.has(f))) return invalid()
  const unique = mapping.filter(f => !['ignore','earned','deducted','extraHours'].includes(f))
  if (new Set(unique).size !== unique.length || !mapping.includes('number')
    || (hours && (!mapping.includes('date') || !mapping.some(f => f === 'normalHours' || f === 'extraHours')))
    || (!hours && !people && (!mapping.includes('gross') || !mapping.includes('net')))) return invalid()
  const hasTerms = people && mapping.some(f => termFields.some(k => k === f))
  if (hasTerms && !termFields.every(f => mapping.includes(f))) return invalid()
  const detected = hours ? null : defaultTotal(table)
  if ((detected && detected !== total) || (total && (people || hours || total > table.rows.length + 1)))
    return invalid()
  const edits = new Map(decisions.map(d => [d.row, d]))
  if (edits.size !== decisions.length || decisions.some(d => d.row === total || d.row > table.rows.length + 1
    || Object.keys(d.cells ?? {}).some(k => Number(k) >= mapping.length))) return invalid()
  const population = new Map(context.people.map(e => [e.number, e])), byId = new Map(context.people.map(e => [e.id, e]))
  const linkedSubjects = new Set(context.people.flatMap(person => person.uoaSubject ? [person.uoaSubject] : []))
  const selectedSubjects = new Set<string>()
  const repeatedSubjects = new Set<string>()
  for (const decision of decisions) {
    if (!decision.uoaSubject) continue
    if (selectedSubjects.has(decision.uoaSubject)) repeatedSubjects.add(decision.uoaSubject)
    selectedSubjects.add(decision.uoaSubject)
  }
  const planned: Planned[] = [], rows: Preview['rows'] = [], totals: Preview['totals'] = []
  const sums = mapping.map(() => 0n), seen = new Map<string, number>()
  let blocked = false
  for (let i = 0; i < table.rows.length; i++) {
    const row = i + 2
    if (row === total) continue
    const edit = edits.get(row), cells = table.rows[i]!.map((v,c) => (edit?.cells?.[c] ?? v).trim())
    const get = (f: ImportField) => cells[mapping.indexOf(f)] ?? ''
    const number = get('number'), employee = edit?.employee ? byId.get(edit.employee) : population.get(number)
    const result: Preview['rows'][number] = { row, number: employee?.number ?? number, status:'ready' }
    rows.push(result)
    if (edit?.skip) { result.status = 'skip'; continue }
    if (edit?.employee && !employee) return invalid()
    const personKey = hours ? JSON.stringify([employee?.number ?? number, get('date')]) : employee?.number ?? number
    const prior = seen.get(personKey)
    if (prior !== undefined) { rows[prior]!.status = result.status = hours ? 'repeatDay' : 'repeat'; continue }
    seen.set(personKey, rows.length - 1)
    if (!employee && !(people && edit?.create && number)) { result.status = 'unmatched'; continue }
    if (employee && edit?.create) { result.status = 'invalid'; continue }
    if (edit?.uoaSubject && (linkedSubjects.has(edit.uoaSubject) || repeatedSubjects.has(edit.uoaSubject))) {
      result.status = 'memberInUse'; continue
    }
    const item: Planned = { row, number: result.number, ...(employee && { employeeId: employee.id }),
      ...(edit?.uoaSubject && { uoaSubject: edit.uoaSubject }) }
    try {
      if (hours) {
        const date = z.string().date().parse(get('date'))
        if (!employee || date < hours.start || date > hours.end) { result.status = 'invalid'; continue }
        const term = employee.hourlyTerms?.find(t => t.start <= date)
        if (!term?.rates || term.currency !== context.currency) { result.status = 'terms'; continue }
        if (hours.occupied.has(employee.id + ':' + date)) { result.status = 'existingDay'; continue }
        if (!get('normalHours') && !mapping.some((f,c) => f === 'extraHours' && cells[c])) {
          result.status = 'invalid'; continue
        }
        const extraHours = mapping.flatMap((f,c) => f === 'extraHours' && cells[c]
          ? [{ kind:table.columns[c]!.trim(), hours:cells[c]! }] : [])
        if (extraHours.some(h => !term.rates!.extra.some(rate => rate.kind === h.kind))) {
          result.status = 'terms'; continue
        }
        item.day = { date, termId:term.id,
          hours:PayrollTimeHoursSchema.parse({ normalHours:get('normalHours') || '0', extraHours }) }
      } else if (people) {
        if (!employee) {
          const name = PayrollPayslipNameSchema.safeParse(edit?.payslipName ?? get('payslipName'))
          if (!name.success) { result.status = 'missingName'; continue }
          item.payslipName = name.data
          PayrollCommandSchema.parse({ action:'employee', employerId: context.employerId,
            employeeNumber:number, payslipName:name.data })
        }
        if (hasTerms) {
          if (get('country') !== context.country) { result.status = 'terms'; continue }
          const command = { action:'terms' as const, employeeId: employee?.id ?? newEmployeePlaceholder, effectiveOn:get('effective'),
            jobTitle:get('job'), country:get('country'), currency:get('currency'), frequency:get('frequency'), basePay:get('base') }
          const terms = PayrollCommandSchema.parse(command)
          if (terms.action !== 'terms') return invalid()
          normalizePay(terms.currency, terms.basePay)
          if (employee?.termDates.includes(terms.effectiveOn)) { result.status = 'terms'; continue }
          item.terms = terms
        } else if (employee) { result.status = 'repeat'; continue }
        if (!employee) result.status = 'create'
      } else {
        const currency = context.currency!
        if (!employee?.eligible) { result.status = 'terms'; continue }
        if (mapping.includes('currency') && get('currency') !== currency) { result.status = 'currency'; continue }
        const precision = PAYROLL_PRECISION[currency]
        const units = cells.map((v,c) => moneyFields.has(mapping[c]!) ? decimalUnits(normalizePay(currency,
          v), precision) : 0n)
        const extra = units.reduce((n,v,c) => n + (mapping[c] === 'earned' ? v : 0n), 0n)
        item.lines = mapping.flatMap((field,c): PayrollLine[] => {
          const kind = field === 'employer' ? 'employerLiability' : ['gross','earned'].includes(field) ? 'earning' : 'deduction'
          if (!moneyFields.has(field) || field === 'net') return []
          return [{ kind, label: table.columns[c]!, amount: formatFinanceUnits(precision,units[c]! - (field === 'gross' ? extra : 0n)) }]
        })
        const amounts = payrollAmounts(currency,item.lines,false)
        if (amounts.net !== normalizePay(currency,get('net'))) {
          Object.assign(result,{ status:'net', actual:get('net'), expected:amounts.net }); continue
        }
        units.forEach((n,c) => { sums[c] = sums[c]! + n })
      }
      planned.push(item)
    } catch { result.status = 'invalid' }
  }
  if (total) mapping.forEach((field,c) => {
    if (!moneyFields.has(field)) return
    const actual = table.rows[total - 2]![c]?.trim() ?? ''
    if (!actual) return
    const currency = context.currency!, expected = formatFinanceUnits(PAYROLL_PRECISION[currency],sums[c]!)
    try { if (normalizePay(currency,actual) === expected) return } catch { /* show the literal beside the sum */ }
    totals.push({ column:table.columns[c]!, actual, expected })
  })
  if (total && !mapping.some((field,c) => moneyFields.has(field) && table.rows[total-2]![c]?.trim())) blocked = true
  const ok = planned.length && !blocked && !totals.length && rows.every(r => ['skip','ready','create'].includes(r.status))
  return { planned, preview:{ rows, totals, token:ok ? digest({ hash:table.hash,
    choices, planned, target:context.target,
    currency:context.currency, version:context.version }) : null } }
}
