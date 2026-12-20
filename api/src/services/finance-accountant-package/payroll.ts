import { createHash, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { accountantPeriod } from '@nessie/schemas/finance-cash-reports'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'
import { PAYROLL_PRECISION, PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import type { EmployeeAccess } from '../finance-employee/access.js'
import { lockPayrollBook } from '../finance-payroll/book-lock.js'
import { isOwnPayslip, requireExportProof } from '../finance-payroll/recipient-access.js'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'
import { renderAccountantPart } from './part.js'
import { runParticipation } from '../finance-payroll/participation.js'
import { payrollPaymentState } from '../finance-payroll/payments.js'
import { readPayslip, recheckPayrollLimit } from '../finance-payroll/read.js'
import { readablePayslip } from '../finance-payroll/payslip-view.js'
import { digest, missing, periodRecord } from '../finance-payroll/records.js'
import { resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'
import type { AddMember } from './spool.js'

export type PayrollSelection = { month: string } | { runId: string }
const fields = ['employer', 'employerId', 'country', 'periodId', 'startOn', 'endOn', 'payOn', 'runKind',
  'correctsPeriodId', 'correctionReason', 'employeeNumber', 'payslipName', 'department', 'costCode', 'kind',
  'label', 'amount', 'currency', 'paySource', 'sourceReference', 'sourceDetails', 'timeSource',
  'paidOn', 'exclusionReason']
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const day = (date: Date) => date.toISOString().slice(0, 10)
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** The route holds payroll view and export. Whole-run papers also require unrestricted payroll visibility. */
export async function stagePayrollPapers(db: PrismaClient, actor: AuthorizedActionContext, selection: PayrollSelection,
  prepareOwn: () => Promise<EmployeeAccess>, add?: AddMember, entityRef?: FinanceEntityRef) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  await recheckPayrollLimit(db, actor, null, true)
  const resolved = await resolveFinanceEntityKey(db, scope, entityRef?.entityId ?? entityRef?.entityKey)
  const bookScope = { ...scope, entityKey: resolved.entityKey }
  const resolvedRef: FinanceEntityRef = {
    ...(resolved.entityId ? { entityId: resolved.entityId } : {}),
    entityKey: resolved.entityKey,
  }
  const period = 'month' in selection ? accountantPeriod(selection.month) : undefined
  const runs = await db.payrollPeriod.findMany({ where: { book: bookScope, status: 'finalized',
    ...('runId' in selection ? { id: selection.runId }
      : { endOn: { gte: new Date(period!.since), lte: new Date(period!.until) } }) },
    orderBy: [{ endOn: 'asc' }, { id: 'asc' }], include: {
      employer: { select: { country: true, versions: { orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }],
        select: { effectiveOn: true, details: true } } } },
      entries: { orderBy: { id: 'asc' }, select: { id: true, employeeId: true,
        term: { select: { department: { select: { name: true, costCode: true } } } } } },
    } })
  if ('runId' in selection && !runs.length) return missing()
  const members: Array<{ filename: string; bytes: number; sha256: string }> = []
  const write = async (filename: string, content: string | Buffer) => {
    if (!add) return
    const bytes = typeof content === 'string' ? Buffer.from(content) : content
    await add(filename, bytes)
    members.push({ filename, bytes: bytes.length, sha256: sha256(bytes) })
  }
  const subject = actor.actionContext.uoaIdentity?.subject
  const runIds = runs.map(run => run.id)
  const exclusions = new Set<string>()
  let own: EmployeeAccess | null = null
  const includesOwn = async (client: Prisma.TransactionClient) => {
    if (!subject || !runIds.length) return false
    const employee = { uoaSubject: subject }
    const matches = await client.payrollEntry.findMany({
      where: { periodId: { in: runIds }, period: { book: bookScope },
        OR: [{ recipient: employee }, { term: { employee } }] },
      select: { recipient: { select: { uoaSubject: true } },
        term: { select: { employee: { select: { uoaSubject: true } } } } } })
    // Check every sealed/current pair before offering confirmation for any of them.
    for (const row of matches) isOwnPayslip(subject, row)
    return matches.length > 0 || exclusions.size > 0 && !!await client.payrollEmployee.findFirst({
      where: { book: bookScope, id: { in: [...exclusions] }, uoaSubject: subject }, select: { id: true } })
  }
  if (await includesOwn(db)) {
    own = await prepareOwn()
    await requireExportProof(db, actor, own)
  }
  const receipts: Prisma.PayrollMutationCreateManyInput[] = []
  let csv: Buffer | undefined
  for (const run of runs) {
    const path = 'payroll/' + run.id + '/'
    const payments = []
    const rows: Record<string, unknown>[] = []
    const version = run.employer?.versions.find(v => v.effectiveOn <= run.payOn)
    const context = { employer: version && EmployerDetailsSchema.parse(version.details).legalName,
      employerId: run.employerId, periodId: run.id, startOn: day(run.startOn), endOn: day(run.endOn),
      payOn: day(run.payOn), runKind: run.correctsPeriodId ? 'correction' : 'pay_run',
      correctsPeriodId: run.correctsPeriodId, correctionReason: run.reason, currency: run.currency }
    const payment = await payrollPaymentState(db, run, run.entries.map(entry => entry.id), true)
    const paidOn = new Map(payment.batches.filter(batch => !batch.undone)
      .flatMap(batch => batch.entryIds.map(id => [id, batch.paidOn] as const)))
    const totals = new Map<string, { kind: string; label: string; units: bigint }>()
    const scale = PAYROLL_PRECISION[PayrollCurrencySchema.parse(run.currency)]
    for (const { id, term } of run.entries) {
      const slip = await readPayslip(db, actor, id, Boolean(add), { own, receipts }, resolvedRef)
      payments.push({ employeeNumber: slip.employeeNumber, entryId: id, gross: slip.entry.gross,
        net: slip.entry.net, employerLiability: slip.entry.employerLiability,
        sourceReference: slip.entry.sourceReference })
      if (add) await write(path + 'payslips/' + id + '.txt', readablePayslip(slip.view))
      for (const line of slip.entry.lines) {
        rows.push({ ...context, country: slip.term.country, employeeNumber: slip.employeeNumber,
          employer: slip.view.employer ?? context.employer, payslipName: slip.view.workerName,
          department: term.department?.name, costCode: term.department?.costCode, kind: line.kind,
          label: line.label, amount: line.amount, paySource: slip.entry.source.kind,
          sourceDetails: slip.entry.source, timeSource: line.time,
          sourceReference: slip.entry.sourceReference, paidOn: paidOn.get(id) })
        const key = JSON.stringify([line.kind, line.label])
        const total = totals.get(key) ?? { kind: line.kind, label: line.label, units: 0n }
        total.units += decimalUnits(line.amount, scale)
        totals.set(key, total)
      }
    }
    const { excludedPeople, participationHistory } = await runParticipation(db, run, run.entries.map(e => e.employeeId))
    const reasons = new Map(participationHistory.map(event => [event.employeeId, event.reason]))
    const terms = await db.payrollTerm.findMany({
      where: { bookId: run.bookId, id: { in: excludedPeople.map(e => e.termId) } },
      select: { id: true, country: true, department: { select: { name: true, costCode: true } } } })
    const byId = new Map(terms.map(term => [term.id, term]))
    for (const person of excludedPeople) {
      exclusions.add(person.employeeId)
      const term = byId.get(person.termId)
      rows.push({ ...context, country: term?.country ?? run.employer?.country, employeeNumber: person.employeeNumber,
        department: term?.department?.name, costCode: term?.department?.costCode,
        kind: 'excluded', exclusionReason: reasons.get(person.employeeId) })
    }
    const workingPaper = renderAccountantPart({ fields, format: 'csv' }, rows)
    if (!add) csv = workingPaper
    await write(path + 'working-paper.csv', workingPaper)
    await write(path + 'payment-list.json', json({ period: periodRecord(run), payments }))
    const items = [...totals.values()].map(({ kind, label, units }) =>
      ({ kind, label, amount: formatFinanceUnits(scale, units) }))
    await write(path + 'totals-by-kind.json', json({ periodId: run.id, currency: run.currency, totals: items }))
    const command = { periodId: run.id, version: run.version, csvSha256: sha256(workingPaper), selection,
      format: add ? 'zip' : 'csv' }
    receipts.push({ bookId: run.bookId, key: randomUUID(), actorId: actor.actor.actorId,
      inputHash: digest(command), resultId: run.id, action: 'working_papers_download', command })
  }
  await write('payroll/manifest.json', json({ schemaVersion: 1, purpose: 'finalized_payroll_working_papers',
    scope, selection, periodBasis: 'run_end_date', coverage: 'selected_team', runIds,
    members, paymentExecution: false, statutoryFiling: false }))
  return { csv, recheck: async () => {
    // Exclusions have no sealed slip. Prepare interactive authority outside the book lock.
    if (!own && exclusions.size && await includesOwn(db)) own = await prepareOwn()
    await db.$transaction(async tx => {
      await lockPayrollBook(tx, scope)
      await recheckPayrollLimit(tx, actor, null, true)
      if (await includesOwn(tx)) await requireExportProof(tx, actor, own)
      if (receipts.length) await tx.payrollMutation.createMany({ data: receipts })
    })
  } }
}
