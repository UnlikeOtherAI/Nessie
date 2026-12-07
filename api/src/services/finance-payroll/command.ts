import { checkPreparedTime } from '../payroll-time/preparation.js'
import { Prisma, type PayrollPeriod, type PayrollTerm, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { PayrollEntryCommandSchema, PayrollEntrySchema, PayrollRequestSchema, type PayrollCommand,
  type PayrollLine } from '@nessie/schemas/finance-payroll-records'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { requirePayrollTeamSubjects, requireUnusedPayrollSubject } from './member-binding.js'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { conflict, digest, normalizePay, PayrollError, entryRecord, invalid, missing, payslip,
  slipInclude } from './records.js'
import { commandRules, payrollRules, wasPreparedBy } from './access.js'
import { approveDepartments, requireApprovalVisibility, requireUnrestrictedPayroll } from '../payroll-setup/approvals.js'
import { effectiveEmployer, datedPayrollSettings } from '../payroll-setup/settings.js'
import { runParticipation, updateParticipation } from './participation.js'
import { validateRunDates } from './deferred.js'
import { reviseDraftRoster } from './roster-revisions.js'
import { entryTerm, saveEntry } from './entries.js'
import { validatePayment, normalizePaymentCommand } from './payments.js'

export async function applyPayrollCommand(tx: Prisma.TransactionClient,
  bookId: string, actorId: string, command: PayrollCommand) {
  if (command.action === 'employee') {
    if (!await tx.payrollEmployer.findFirst({ where: { id: command.employerId, bookId } })) return missing()
    await requireUnusedPayrollSubject(tx, bookId, command.employerId, command.uoaSubject)
    return (await tx.payrollEmployee.create({ data: { bookId, employerId: command.employerId,
      employeeNumber: command.employeeNumber, payslipName: command.payslipName, uoaSubject: command.uoaSubject ?? null } })).id
  }
  if (command.action === 'payslipName') {
    if (command.expectedName === command.payslipName || (command.expectedName && !command.reason)) return invalid()
    const changed = await tx.payrollEmployee.updateMany({ where: { bookId, id: command.employeeId, payslipName: command.expectedName },
      data: { payslipName: command.payslipName } })
    if (!changed.count) return conflict()
    return command.employeeId
  }
  if (command.action === 'member') {
    if (command.expectedSubject === command.uoaSubject || (command.expectedSubject && !command.reason)) return invalid()
    const person = await tx.payrollEmployee.findFirst({ where: { bookId, id: command.employeeId }, select: { id: true, employerId: true } })
    if (!person) return missing()
    await requireUnusedPayrollSubject(tx, bookId, person.employerId, command.uoaSubject, person.id)
    const changed = await tx.payrollEmployee.updateMany({ where: { bookId, id: person.id, uoaSubject: command.expectedSubject },
      data: { uoaSubject: command.uoaSubject } })
    if (!changed.count) return conflict()
    return person.id
  }
  if (command.action === 'terms') {
    const { employeeId, currency, jobTitle, country, frequency } = command
    const person = await tx.payrollEmployee.findFirst({ where: { bookId,
      id: employeeId }, include: { employer: true } })
    if (!person || (person.employer && person.employer.country !== country)) return invalid()
    if (command.departmentId && (!person.employer || !await tx.payrollDepartment.findFirst({
      where: { id: command.departmentId, bookId, employerId: person.employer.id, archived: false } }))) return missing()
    const effectiveOn = new Date(command.effectiveOn)
    // Earlier terms may be recorded for unused dates. A signed-off entry retains the terms used to approve it.
    const next = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, effectiveOn: { gt: effectiveOn } },
      orderBy: { effectiveOn: 'asc' }, select: { effectiveOn: true } })
    if (await tx.payrollEntry.findFirst({ where: { bookId, employeeId, period: { correctsPeriodId: null,
      status: { in: ['approved', 'finalized'] }, endOn: { gte: effectiveOn }, ...(next &&
        { startOn: { lt: next.effectiveOn } }) } },
    select: { id: true } })) return conflict()
    const previous = command.departmentId === undefined ? await tx.payrollTerm.findFirst({
      where: { bookId, employeeId, effectiveOn: { lt: effectiveOn } }, orderBy: { effectiveOn: 'desc' },
      select: { departmentId: true },
    }) : null
    const departmentId = command.departmentId === undefined ? previous?.departmentId : command.departmentId
    const basePay = normalizePay(currency, command.basePay)
    const term = await tx.payrollTerm.create({ data: { bookId, employeeId, departmentId, effectiveOn,
      currency, jobTitle, country, frequency, basePay } })
    await reviseDraftRoster(tx, actorId, term, person.employerId)
    return term.id
  }
  if (command.action === 'period') {
    if (command.startOn > command.endOn) return invalid()
    await validateRunDates(tx, bookId, command)
    const payOn = new Date(command.payOn)
    await effectiveEmployer(tx, bookId, command.employerId, payOn)
    const { revision: settingsRevision, settings } = await datedPayrollSettings(tx, bookId, payOn)
    return (await tx.payrollPeriod.create({ data: { bookId, employerId: command.employerId, settingsRevision,
      secondApprover: settings.secondApprover, currency: command.currency, startOn: new Date(command.startOn),
      endOn: new Date(command.endOn), payOn, taxPayOn: command.taxPayOn ? new Date(command.taxPayOn) : null } })).id
  }
  const period = await tx.payrollPeriod.findFirst({ where: { id: command.periodId, bookId } })
  if (!period) return missing()
  if (period.version !== command.version) return conflict()
  if (command.action === 'participation') return invalid() // savePayroll also records the term and version in the mutation.
  if (command.action === 'entry') return saveEntry(tx, period, command)
  if (command.action === 'markPaid' || command.action === 'undoPayment') return validatePayment(tx, period, command)
  if (command.action === 'correct') {
    if (period.status !== 'finalized') return conflict()
    const { revision: settingsRevision, settings } = await datedPayrollSettings(tx, bookId, period.payOn)
    return (await tx.payrollPeriod.create({ data: { bookId, employerId: period.employerId, settingsRevision,
      secondApprover: settings.secondApprover, correctsPeriodId: period.id, reason: command.reason,
      currency: period.currency, startOn: period.startOn, endOn: period.endOn,
      payOn: period.payOn, taxPayOn: period.taxPayOn } })).id
  }
  const approving = command.action === 'approve'
  if (period.status !== (approving ? 'draft' : 'approved')) return conflict()
  if (approving && period.secondApprover && await wasPreparedBy(tx, bookId, period.id, actorId)) throw new PayrollError('second_approver')
  if (approving) await checkPreparedTime(tx, period)
  const entries = await tx.payrollEntry.findMany({ where: { bookId, periodId: period.id }, include: slipInclude })
  const departments = entries.map(e => e.term.departmentId)
  let completeRoster = true
  if (!period.correctsPeriodId && (approving || !entries.length)) {
    const coverage = await runParticipation(tx, period, entries.map(e => e.employeeId))
    const limit = await tx.payrollApproverLimit.findUnique({ where: { bookId_actorId: { bookId, actorId } } })
    const outstanding = coverage.outstandingPeople
    completeRoster = !outstanding.length
    if (outstanding.some(p => !limit || (p.departmentId && limit.departmentIds.includes(p.departmentId)))) {
      throw new PayrollError('incomplete')
    }
    departments.push(...coverage.excludedPeople.map(p => p.departmentId), ...outstanding.map(p => p.departmentId))
  }
  if (!entries.length && !departments.length) return invalid()
  const transition = { status: approving ? 'approved' : 'finalized', version: period.version + 1 }
  for (const entry of entries) {
    if (approving) {
      const verified = entryRecord(entry, period)
      if (entry.termId !== await entryTerm(tx, period, entry.employeeId,
        verified.lines.every(line => !!line.time), verified.source.kind !== 'calculated')) return conflict()
    } else {
      const slipDigest = digest(payslip(entry, { ...period, ...transition }))
      await tx.payrollEntry.update({ where: { id: entry.id }, data: { slipDigest } })
    }
  }
  if (approving && !await approveDepartments(tx, period, actorId,
    departments, completeRoster)) return period.id
  await tx.payrollPeriod.update({ where: { id: period.id }, data: transition })
  return period.id
}

type Tx = Prisma.TransactionClient
export async function lockPayrollBook(tx: Tx, { organizationId, teamId }: { organizationId: string; teamId: string }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'payroll:' + organizationId + ':' + teamId},0))`
}
type Write = { key: string; action: PayrollCommand['action'] | 'calculate' | 'import' | 'undoImport' | 'importPeople' | 'undoPeople' | 'time_import' | 'time_undoImport'; intent: Prisma.InputJsonObject;
  prepare?: () => Promise<void>;
  run: (tx: Tx, bookId: string, actorId: string) => Promise<{ id: string; audit: Prisma.InputJsonObject }> }

export async function writePayroll(db: PrismaClient, actor: AuthorizedActionContext, write: Write) {
  const { key, action, intent } = write
  const rules = action === 'period' && intent.deferredFrom
    ? [...commandRules.period, 'peopleView' as const]
    : action === 'time_import' || action === 'time_undoImport'
    ? [...commandRules.entry, 'peopleEdit' as const]
    : action === 'importPeople' || action === 'undoPeople'
    ? [...commandRules.employee, 'peopleEdit' as const]
    : commandRules[action === 'calculate' || action === 'import' || action === 'undoImport' ? 'entry' : action]
  const accesses = await Promise.all(rules.map(rule =>
    prepareFinanceNativeAccess(db, actor, payrollRules[rule])))
  const access = accesses[0]!
  const checkDepartments = async (client: Tx) => {
    if (action === 'approve' && typeof intent.periodId === 'string') {
      await requireApprovalVisibility(client, access, access.sponsorUserId, intent.periodId)
    } else await requireUnrestrictedPayroll(client, access, access.sponsorUserId)
  }
  const recheck = async () => {
    for (const admission of accesses) await admission.recheckDelivery(db)
    await checkDepartments(db)
  }
  const { organizationId, teamId, sponsorUserId: actorId } = access
  const inputHash = digest({ action, intent })
  try {
    await write.prepare?.()
    const id = await db.$transaction(async tx => {
      await lockPayrollBook(tx, { organizationId, teamId })
      await checkDepartments(tx)
      for (const admission of accesses) await admission.lockForCommit(tx)
      for (const admission of accesses) await admission.consume(tx)
      const book = await tx.payrollBook.upsert({ where: { organizationId_teamId: { organizationId, teamId } },
        create: { organizationId, teamId }, update: {}, select: { id: true } })
      const where = { bookId: book.id, key }
      const existing = await tx.payrollMutation.findUnique({ where: { bookId_key: where } })
      if (existing && (existing.actorId !== actorId || existing.inputHash !== inputHash)) return conflict()
      let resultId = existing?.resultId
      if (!resultId) {
        const result = await write.run(tx, book.id, actorId)
        resultId = result.id
        await tx.payrollMutation.create({ data: { ...where, actorId, inputHash, resultId, action,
          command: result.audit } })
      }
      for (const admission of accesses) await admission.consume(tx)
      return resultId
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
    await recheck()
    return { key, id }
  } catch (error) {
    await recheck()
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return conflict()
    throw error
  }
}

export async function savePayroll(db: PrismaClient, actor: AuthorizedActionContext, input: unknown,
  assuranceResolver?: UoaAssuranceResolver) {
  const parsed = PayrollRequestSchema.safeParse(input)
  if (!parsed.success) return invalid()
  const { key } = parsed.data
  const command = normalizePaymentCommand(parsed.data.command)
  return writePayroll(db, actor, { key, action: command.action, intent: command, prepare: async () => {
    if ((command.action === 'employee' || command.action === 'member') && command.uoaSubject) {
      await requirePayrollTeamSubjects(db, actor, [command.uoaSubject], assuranceResolver)
    }
  }, run: async (tx, bookId, actorId) => command.action === 'participation'
    ? updateParticipation(tx, bookId, command) : ({ id: await applyPayrollCommand(tx,
    bookId, actorId, command), audit: command }) })
}

type CalculationRequest = { key: string; periodId: string; employeeId: string; version: number;
  intent: Prisma.InputJsonObject }
type Calculated = { lines: PayrollLine[]; sourceReference: string; rulesVersion: string;
  evidence: Prisma.InputJsonObject }

/** Trusted engine adapter. Resolve/pin its exact facts on the supplied transaction under the payroll book lock. */
export async function saveCalculatedPayrollEntry(db: PrismaClient, actor: AuthorizedActionContext,
  request: CalculationRequest,
  calculate: (tx: Tx, period: PayrollPeriod, term: PayrollTerm) => Promise<Calculated>) {
  const { key, periodId, employeeId, version, intent } = request
  return writePayroll(db, actor, { key, action: 'calculate', intent: { periodId, employeeId, version, intent },
    run: async (tx, bookId) => {
      const period = await tx.payrollPeriod.findFirst({ where: { id: periodId, bookId } })
      if (!period) return missing()
      if (period.version !== version || period.status !== 'draft' || period.correctsPeriodId) return conflict()
      const termId = await entryTerm(tx, period, employeeId)
      const term = await tx.payrollTerm.findUniqueOrThrow({ where: { bookId_employeeId_id: { bookId, employeeId,
        id: termId } } })
      const { lines, sourceReference, rulesVersion, evidence } = await calculate(tx, period, term)
      const command = PayrollEntryCommandSchema.parse({ action: 'entry', periodId, employeeId, version, sourceReference,
        lines })
      const source = PayrollEntrySchema.shape.source.parse({ kind: 'calculated', rulesVersion,
        evidenceDigest: digest(evidence) })
      return { id: await saveEntry(tx, period, command, source), audit: { ...command, source, evidence, intent } }
    } })
}
