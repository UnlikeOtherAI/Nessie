import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { EmployeeAccess } from '../finance-employee/access.js'
import { payslipProof } from '../finance-employee/presence.js'
import { PayrollError } from './records.js'

type Binding = { recipient: { uoaSubject: string | null } | null; term: { employee: { uoaSubject: string | null } } }

export function isOwnPayslip(subject: string | undefined, row: Binding) {
  if (!subject) return false
  const current = row.term.employee.uoaSubject === subject
  const sealed = row.recipient?.uoaSubject === subject
  if (sealed !== current) throw new PayrollError('recipient_changed')
  return current
}

export async function requireExportProof(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  access: EmployeeAccess | null) {
  const { organizationId, teamId } = actor.tenant
  const subject = actor.actionContext.uoaIdentity?.subject
  if (access && subject && teamId && actor.actionContext.sessionId) {
    await access.check(db)
    if (await payslipProof(db, { actor, scope: { organizationId, teamId }, uoaSubject: subject })) return
  }
  throw new PayrollError('confirmation_required')
}
