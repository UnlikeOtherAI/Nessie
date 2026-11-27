import type { AgentAccessScope, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

type Db = PrismaClient | Prisma.TransactionClient
export type FinancePairedScope = Extract<AgentAccessScope, 'finance_read' | 'finance_write'>

/** The paired program a person's call arrived on, if any. */
export const pairedFinanceCredentialId = (actor: AuthorizedActionContext): string | undefined =>
  actor.actionContext.agentCredentialId

/**
 * A paired program acting for its person at a distance, in the exact shape its
 * credential admission builds: the person is the actor and names themself as
 * the effective human, with no in-house agent, tool or delegation. Everything
 * else that carries a credential id has no Finance standing.
 */
export const isPairedFinanceHuman = (actor: AuthorizedActionContext): boolean =>
  Boolean(actor.actionContext.agentCredentialId) && actor.actor.actorType === 'user'
  && !actor.actionContext.agentId && !actor.actionContext.toolId
  && actor.actionContext.effectiveUserId === actor.actor.actorId

/**
 * The Finance permissions this live credential holds, read from its own row on
 * every call so revoking or expiring the program ends its Finance reach at once.
 * Null when the actor is not a paired person or the credential is no longer live.
 */
export const pairedFinanceScopes = async (
  db: Db, actor: AuthorizedActionContext, required: AgentAccessScope[] = [],
): Promise<FinancePairedScope[] | null> => {
  const id = pairedFinanceCredentialId(actor)
  if (!id || !isPairedFinanceHuman(actor)) return null
  const credential = await db.agentAccessCredential.findFirst({
    where: { id, userId: actor.actor.actorId, revokedAt: null, expiresAt: { gt: new Date() },
      ...(required.length ? { scopes: { hasEvery: required } } : {}) },
    select: { scopes: true },
  })
  if (!credential) return null
  return credential.scopes.filter((scope): scope is FinancePairedScope =>
    scope === 'finance_read' || scope === 'finance_write')
}

/** Pin the credential while an effect commits, so a revocation cannot slip between check and write. */
export const lockPairedFinanceCredential = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
): Promise<void> => {
  const id = pairedFinanceCredentialId(actor)
  if (!id) return
  await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${id}::uuid FOR SHARE`
}

/** What a program-made change adds to an audit row the Finance writers compose themselves. */
export const pairedFinanceAuditMetadata = (actor: AuthorizedActionContext) => {
  const id = pairedFinanceCredentialId(actor)
  return id ? { agentCredentialId: id, via: 'mcp_agent_credential' } : {}
}
