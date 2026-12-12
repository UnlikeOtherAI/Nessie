import { createHash } from 'node:crypto'
import { UoaOrgRequestRejectedError, verifyUoaHumanAction } from '@nessie/runtime'
import type { ExecutorSsoVerification } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { RouteDeps } from '../../routes/types.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import type { EmployeeAccess } from './access.js'

type PayslipIdentity = Pick<EmployeeAccess, 'actor' | 'scope' | 'uoaSubject'>

/** The provider signs this particular action for the exact team, session and identity generation. */
export const payslipDigest = (access: PayslipIdentity) => createHash('sha256').update(JSON.stringify([
  'nessie.own-payroll-records.v1', access.scope.organizationId, access.scope.teamId, access.uoaSubject,
  access.actor.actor.actorId, access.actor.actionContext.sessionId,
  access.actor.actionContext.uoaIdentity?.tokenVersion,
])).digest('hex')

export async function verifyPayslipAccess(deps: RouteDeps, access: EmployeeAccess,
  verification?: ExecutorSsoVerification) {
  const actionDigest = payslipDigest(access)
  try {
    const proof = await verifyUoaHumanAction(deps.prisma, access.actor, { actionDigest,
      description: 'View my personal payroll records in Nessie', verification }, deps.uoaAssuranceResolver, deps.executorAuthorityTransport)
    if (!verification) return proof
    if (!('verified' in proof) || proof.verified !== true || proof.actionDigest !== actionDigest)
      throw new FinanceNativeAccessError('authority_denied')
    const expiresAt = new Date(Date.now() + 5 * 60_000)
    const sessionId = access.actor.actionContext.sessionId!
    await deps.prisma.$transaction(async tx => {
      await access.check(tx)
      await tx.financePayslipVerification.deleteMany({ where: { expiresAt: { lte: new Date() } } })
      await tx.financePayslipVerification.upsert({ where: { sessionId },
        create: { sessionId, scopeHash: actionDigest, expiresAt },
        update: { scopeHash: actionDigest, expiresAt } })
    })
    return { expiresAt: expiresAt.toISOString() }
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) throw new FinanceNativeAccessError('authority_denied')
    throw error
  }
}

export async function payslipProof(db: PrismaClient | Prisma.TransactionClient, access: PayslipIdentity) {
  const proof = await db.financePayslipVerification.findFirst({ where: {
    sessionId: access.actor.actionContext.sessionId!,
    scopeHash: payslipDigest(access), expiresAt: { gt: new Date() } }, select: { expiresAt: true } })
  return proof?.expiresAt ?? null
}
