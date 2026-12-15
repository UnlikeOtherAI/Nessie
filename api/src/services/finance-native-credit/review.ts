import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { withFinanceNativeRead, type FinanceNativeRuntime } from '../finance-native-access.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { loadFinanceNativeCreditOriginal } from './original.js'
import { loadFinanceNativeCreditHistory } from './history.js'

export const FinanceNativeCreditReviewQuerySchema = z.object({ ledgerId: z.string().uuid(),
  originalInvoiceId: z.string().uuid() }).strict()
/** A retained invoice read, not a prospective operation, legal effort record or permission to issue. */
export function readFinanceNativeCreditReview(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) {
  const query = FinanceNativeCreditReviewQuerySchema.parse(input)
  return withFinanceNativeRead(db, actor, 'finance_invoice', current => db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    const ledger = await tx.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
      organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }, select: { id: true } })
    if (!ledger) return refuse('scope_not_found')
    const scope = { ledgerId: ledger.id, organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }
    const original = await loadFinanceNativeCreditOriginal(tx, scope, query.originalInvoiceId)
    const history = await loadFinanceNativeCreditHistory(tx, original)
    return { ledgerId: ledger.id, originalInvoice: { id: original.document.id, number: original.document.number,
      issueDate: original.document.issueDate.toISOString().slice(0, 10), issuer: original.configuration.reference,
      economicDebtor: original.debtor, content: original.input.draft, calculation: original.input.calculation,
      minimumRetainThrough: original.evidence.minimumRetainThrough, legalHold: original.evidence.legalHold },
    expectedCorrectionSequence: history.expectedCorrectionSequence, priorCredits: history.priorCredits,
    capacityBasis: 'cumulative_issued_components' as const, customerAvailability: 'not_asserted' as const,
    issueReadiness: 'unavailable' as const }
  }, { isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 15000 }), runtime)
}
export type FinanceNativeCreditReview = Awaited<ReturnType<typeof readFinanceNativeCreditReview>>
