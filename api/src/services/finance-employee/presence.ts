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
      await tx.ephemeralAuthToken.deleteMany({
        where: { kind: 'finance_payslip_verification', expiresAt: { lte: new Date() } },
      })
      await tx.ephemeralAuthToken.upsert({
        where: { kind_lookupKey: { kind: 'finance_payslip_verification', lookupKey: sessionId } },
        create: {
          kind: 'finance_payslip_verification',
          lookupKey: sessionId,
          payload: { scopeHash: actionDigest },
          expiresAt,
        },
        update: { payload: { scopeHash: actionDigest }, expiresAt },
      })
    })
    return { expiresAt: expiresAt.toISOString() }
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) throw new FinanceNativeAccessError('authority_denied')
    throw error
  }
}

export async function payslipProof(db: PrismaClient | Prisma.TransactionClient, access: PayslipIdentity) {
  const proof = await db.ephemeralAuthToken.findUnique({
    where: {
      kind_lookupKey: {
        kind: 'finance_payslip_verification',
        lookupKey: access.actor.actionContext.sessionId!,
      },
    },
    select: { payload: true, expiresAt: true },
  })
  if (!proof || proof.expiresAt <= new Date()) return null
  const scopeHash = (proof.payload as { scopeHash?: string } | null)?.scopeHash
  return scopeHash === payslipDigest(access) ? proof.expiresAt : null
}
