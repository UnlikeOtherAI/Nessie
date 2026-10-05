import type { PrismaClient } from '@prisma/client'
import type { AgentRecord, AuthorizedActionContext, FinancialBoundary } from '@nessie/schemas'
import {
  agentRecordInclude,
  assertAgentEditAuthority,
  FinancialBoundaryPermanentError,
  mapAgentRecord,
  writeAgentFinancialBoundary,
} from '@nessie/team-admin'

import { emitAuditEvent } from './audit.js'

export type SetAgentFinancialBoundaryResult =
  | { kind: 'not_found' }
  | { kind: 'set'; agent: AgentRecord; changed: boolean }

/**
 * `PUT /api/agents/:agentId/financial-boundary`
 * (docs/standards/financial-boundary.md → "Who writes it").
 *
 * Authorised exactly as an edit of the agent is: the caller must reach it, and
 * `assertAgentEditAuthority` decides — the same predicate `PUT
 * /api/agents/:agentId` asks, which refuses a Nessie-managed agent outright
 * (`SYSTEM_AGENT_IMMUTABLE`). The one writer then refuses `none` over
 * `drafts_only` and is idempotent when the boundary is already on.
 *
 * Throws `AgentEditAuthorityError` (403) and `FinancialBoundaryPermanentError`
 * (409) for the route to answer; a refused attempt to turn the boundary off is
 * recorded before it is thrown.
 */
export const setAgentFinancialBoundary = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { agentId: string; boundary: FinancialBoundary; isAccessible: () => Promise<boolean> },
): Promise<SetAgentFinancialBoundaryResult> => {
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
    select: { financialBoundary: true, id: true, organizationId: true, ownerUserId: true,
      systemManaged: true, visibility: true },
  })
  if (!agent || !(await input.isAccessible())) return { kind: 'not_found' }
  await assertAgentEditAuthority(prisma, {
    organizationId: actorContext.tenant.organizationId,
    ...(actorContext.actionContext.uoaIdentity ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
    userId: actorContext.actor.actorId,
  }, agent)

  const audit = (outcome: 'denied' | 'success', reason?: string) => emitAuditEvent(prisma, {
    actorContext,
    action: 'agent.financial_boundary.set',
    metadata: { boundary: input.boundary, previousBoundary: agent.financialBoundary },
    outcome,
    ...(reason ? { reason } : {}),
    resourceId: agent.id,
    resourceType: 'agent',
  })
  let changed: boolean
  try {
    ({ changed } = await prisma.$transaction((tx) =>
      writeAgentFinancialBoundary(tx, { agentId: agent.id, boundary: input.boundary })))
  } catch (error) {
    if (error instanceof FinancialBoundaryPermanentError) await audit('denied', error.code)
    throw error
  }
  if (changed) await audit('success')

  const row = await prisma.agent.findUniqueOrThrow({ where: { id: agent.id }, include: agentRecordInclude })
  return { kind: 'set', agent: mapAgentRecord(row), changed }
}
