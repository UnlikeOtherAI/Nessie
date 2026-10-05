import type { Prisma } from '@prisma/client'
import { stricterFinancialBoundary, type FinancialBoundary } from '@nessie/schemas'

type BoundaryReader = Pick<Prisma.TransactionClient, 'agent' | 'run'>

/**
 * The boundary a run started for another run is created with
 * (docs/standards/financial-boundary.md → "Inheritance"): the stricter of the
 * parent's effective boundary — its own column, or its agent's — and the new
 * run's own agent's.
 *
 * Read from the rows as they stand, inside the caller's transaction, rather
 * than from what the parent resolved when it started: an agent confined after
 * its run began still binds everything that run starts from then on.
 */
export const inheritedRunFinancialBoundary = async (
  tx: BoundaryReader,
  input: { parentRunId: string; agentId: string },
): Promise<FinancialBoundary> => {
  const parent = await tx.run.findUnique({
    where: { id: input.parentRunId },
    select: { financialBoundary: true, agent: { select: { financialBoundary: true } } },
  })
  const agent = await tx.agent.findUnique({
    where: { id: input.agentId },
    select: { financialBoundary: true },
  })
  return stricterFinancialBoundary(
    parent?.financialBoundary,
    parent?.agent.financialBoundary,
    agent?.financialBoundary,
  )
}
