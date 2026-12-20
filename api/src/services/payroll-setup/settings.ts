import { reviseDraftRoster } from '../finance-payroll/roster-revisions.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { EmployerDetailsSchema, PayrollSettingsSchema, defaultPayrollSettings, PayrollSetupWorkspaceSchema,
  type PayrollSetupCommand } from '@nessie/schemas/finance-payroll-setup'
import { prepareFinanceNativeAccess, protectFinanceNativeAction, isFinanceNativePermissionRefusal } from '../finance-native-access.js'
import { conflict, missing, digest } from '../finance-payroll/records.js'
import { lockPayrollBook } from '../finance-payroll/book-lock.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'

type Tx = Prisma.TransactionClient
const view = { resourceType: 'finance_payroll_setup', action: 'view' } as const
const admin = { ...view, action: 'admin' } as const
const dateString = (date: Date) => date.toISOString().slice(0, 10)
export async function datedPayrollSettings(tx: Tx, bookId: string, on: Date) {
  const version = await tx.payrollSetupVersion.findFirst({ where: { bookId, effectiveOn: { lte: on } },
    orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }] })
  const settings = version ? PayrollSettingsSchema.parse(version.settings) : defaultPayrollSettings
  return { revision: version?.revision ?? 0, settings }
}
export const effectiveEmployer = async (tx: Tx, bookId: string, id: string, on: Date) => {
  const version = await tx.payrollEmployerVersion.findFirst({ where: { employerId: id,
    employer: { bookId }, effectiveOn: { lte: on } },
    orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }] })
  if (!version) return missing()
  return EmployerDetailsSchema.parse(version.details)
}

export async function readPayrollSetup(
  db: PrismaClient, actor: AuthorizedActionContext, entityRef?: FinanceEntityRef,
) {
  let canEdit = true
  try { await prepareFinanceNativeAccess(db, actor, admin) } catch (error) {
    if (!isFinanceNativePermissionRefusal(error)) throw error
    canEdit = false
  }
  return protectFinanceNativeAction(db, actor, [view], () => db.$transaction(async tx => {
    const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
    const { entityKey } = await resolveFinanceEntityKey(
      tx, scope, entityRef?.entityId ?? entityRef?.entityKey,
    )
    const today = dateString(new Date())
    const book = await tx.payrollBook.findUnique({ where: financeBookKeyWhere({ ...scope, entityKey }), include: {
      settings: { orderBy: { revision: 'desc' } },
      employers: { include: { _count: { select: { employees: true } }, versions: { orderBy: { revision: 'desc' } },
        departments: { where: { archived: false }, orderBy: { name: 'asc' } } } },
    } })
    // Count only the term in force for each person. Never load pay or personal details into the setup response.
    const counts = book ? await tx.$queryRaw<{ id: string; people: number }[]>`
      SELECT d.department_id AS id, count(*)::int AS people FROM
        (SELECT DISTINCT ON (employee_id) department_id FROM payroll_terms WHERE book_id = ${book.id}::uuid AND superseded_at IS NULL
         AND effective_on <= ${today}::date ORDER BY employee_id, effective_on DESC) d
      WHERE d.department_id IS NOT NULL GROUP BY d.department_id` : []
    const people = new Map(counts.map(row => [row.id, row.people]))
    return PayrollSetupWorkspaceSchema.parse({ ...scope, canEdit, today,
      settings: book ? (await datedPayrollSettings(tx, book.id, new Date(today))).settings : defaultPayrollSettings,
      revision: book?.settings[0]?.revision ?? 0,
      versions: book?.settings.map(v => ({ ...v, effectiveOn: dateString(v.effectiveOn) })) ?? [],
      employers: book?.employers.map(e => ({ id: e.id, country: e.country, people: e._count.employees,
        revision: e.versions[0]?.revision ?? 0, versions: e.versions.map(v =>
          ({ ...v, effectiveOn: dateString(v.effectiveOn) })),
        departments: e.departments.map(d => ({ id: d.id, name: d.name,
          costCode: d.costCode, people: people.get(d.id) ?? 0 })) })) ?? [],
    })
  }, { isolationLevel: 'RepeatableRead' }))
}

async function archiveDepartment(tx: Tx, bookId: string, actorId: string, id: string, replacementId: string | null) {
  const department = await tx.payrollDepartment.findFirst({ where: { bookId, id, archived: false } })
  if (!department) return missing()
  if (replacementId && (replacementId === id || !await tx.payrollDepartment.findFirst({
    where: { bookId, employerId: department.employerId, id: replacementId, archived: false } }))) return conflict()
  const today = new Date(dateString(new Date()))
  const current = await tx.payrollTerm.findMany({ where: { bookId, supersededAt: null, effectiveOn: { lte: today },
    employee: { employerId: department.employerId } },
    orderBy: [{ employeeId: 'asc' }, { effectiveOn: 'desc' }], distinct: ['employeeId'] })
  const assigned = current.filter(term => term.departmentId === id)
  // A scheduled immutable term must be resolved before its department can be retired.
  if (await tx.payrollTerm.count({ where: { bookId, supersededAt: null, departmentId: id,
    effectiveOn: { gt: today } } })
    || assigned.length && !replacementId) return conflict()
  for (const term of assigned) {
    if (term.effectiveOn.getTime() === today.getTime() || await tx.payrollEntry.findFirst({ where: {
      employeeId: term.employeeId, period: { endOn: { gte: today }, status: { in: ['approved', 'finalized'] } },
    }, select: { id: true } })) return conflict()
    const { employeeId, jobTitle, country, currency, frequency, basePay } = term
    const replacement = await tx.payrollTerm.create({ data: {
      bookId, employeeId, jobTitle, country, currency, frequency, basePay,
      effectiveOn: today, departmentId: replacementId } })
    await reviseDraftRoster(tx, actorId, replacement, department.employerId)
  }
  await tx.payrollDepartment.update({ where: { id }, data: { archived: true } })
  return id
}

async function apply(tx: Tx, bookId: string, actorId: string, input: PayrollSetupCommand) {
  if (input.action === 'settings') {
    const latest = await tx.payrollSetupVersion.findFirst({ where: { bookId }, orderBy: { revision: 'desc' } })
    if ((latest?.revision ?? 0) !== input.expectedRevision) return conflict()
    await tx.payrollSetupVersion.create({ data: { bookId, revision: input.expectedRevision + 1,
      effectiveOn: new Date(input.effectiveOn), settings: input.settings } })
    return bookId
  }
  if (input.action === 'archiveDepartment') return archiveDepartment(tx, bookId, actorId, input.departmentId, input.replacementId)
  const employer = input.action === 'employer' ? await tx.payrollEmployer.create({ data: { bookId, country: input.country } })
    : await tx.payrollEmployer.findFirst({ where: { bookId, id: input.employerId } })
  if (!employer) return missing()
  const employerId = employer.id
  if (input.action === 'department')
    return (await tx.payrollDepartment.create({ data: { bookId, employerId,
      name: input.name, costCode: input.costCode } })).id
  const latest = await tx.payrollEmployerVersion.findFirst({ where: { employerId }, orderBy: { revision: 'desc' } })
  const revision = latest?.revision ?? 0
  if (input.action === 'details' && revision !== input.expectedRevision) return conflict()
  await tx.payrollEmployerVersion.create({ data: { employerId, revision: revision + 1,
    effectiveOn: new Date(input.effectiveOn), details: input.details } })
  return employerId
}
export async function savePayrollSetup(db: PrismaClient, actor: AuthorizedActionContext,
  key: string, command: PayrollSetupCommand, entityRef?: FinanceEntityRef) {
  const access = await prepareFinanceNativeAccess(db, actor, admin)
  const { organizationId, teamId, sponsorUserId: actorId } = access
  try {
    const id = await db.$transaction(async tx => {
      await lockPayrollBook(tx, { organizationId, teamId })
      await access.lockForCommit(tx)
      await access.consume(tx)
      const resolved = await resolveFinanceEntityKey(
        tx, { organizationId, teamId }, entityRef?.entityId ?? entityRef?.entityKey,
      )
      const { id: bookId } = await tx.payrollBook.upsert({
        where: financeBookKeyWhere({ organizationId, teamId, entityKey: resolved.entityKey }),
        create: {
          organizationId,
          teamId,
          entityKey: resolved.entityKey,
          entityId: resolved.entityId,
        },
        update: {},
        select: { id: true },
      })
      const action = 'setup.' + command.action
      const inputHash = digest({ action, command })
      const receipt = await tx.payrollMutation.findUnique({ where: { bookId_key: { bookId, key } } })
      if (receipt && (receipt.actorId !== actorId || receipt.inputHash !== inputHash)) return conflict()
      if (receipt) return receipt.resultId
      const resultId = await apply(tx, bookId, actorId, command)
      await tx.payrollMutation.create({ data: { bookId, key, actorId,
        resultId, inputHash, action, command: { action } } })
      await access.consume(tx)
      return resultId
    }, { timeout: 15000 })
    await access.recheckDelivery(db)
    return { key, id }
  } catch (error) {
    await access.recheckDelivery(db)
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return conflict()
    throw error
  }
}
