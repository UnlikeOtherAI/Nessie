import type { Prisma } from '@prisma/client'
import type { FinancialBoundary } from '@nessie/schemas'

/**
 * The one writer of `agents.financial_boundary`
 * (docs/standards/financial-boundary.md → "Who writes it").
 *
 * The boundary goes one way. This function can only ever write
 * `drafts_only`, and only over `none`; asked for `none` on a confined agent it
 * refuses with `FINANCIAL_BOUNDARY_PERMANENT`, and asked for `none` on an
 * unconfined one there is nothing to write. A database trigger refuses the
 * lowering update from any other source as well.
 *
 * It decides nothing about *who* may ask: the agent route authorises the
 * caller as an edit of that agent, and `ensureGlobalAgent` writes a
 * blueprint's value at boot.
 */

export const FINANCIAL_BOUNDARY_PERMANENT = 'FINANCIAL_BOUNDARY_PERMANENT' as const

export class FinancialBoundaryPermanentError extends Error {
  override readonly name = 'FinancialBoundaryPermanentError'
  readonly code = FINANCIAL_BOUNDARY_PERMANENT
  constructor() {
    super('This agent is drafts only, and that cannot be turned off.')
  }
}

export const writeAgentFinancialBoundary = async (
  db: Pick<Prisma.TransactionClient, 'agent'>,
  input: { agentId: string; boundary: FinancialBoundary },
): Promise<{ changed: boolean }> => {
  if (input.boundary === 'none') {
    const current = await db.agent.findUnique({
      where: { id: input.agentId },
      select: { financialBoundary: true },
    })
    if (current?.financialBoundary === 'drafts_only') throw new FinancialBoundaryPermanentError()
    return { changed: false }
  }
  const raised = await db.agent.updateMany({
    where: { id: input.agentId, financialBoundary: 'none' },
    data: { financialBoundary: 'drafts_only' },
  })
  return { changed: raised.count === 1 }
}
