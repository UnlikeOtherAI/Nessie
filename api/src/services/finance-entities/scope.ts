import type { Prisma, PrismaClient } from '@prisma/client'
// The worker resolves the same books when mail is saved to Finance, so the resolver lives in the shared package.
import { resolveFinanceEntityKey, type FinanceBookKeyScope } from '@nessie/team-admin'

export { DEFAULT_FINANCE_ENTITY_KEY, FinanceEntityError, financeBookKeyWhere, financeReceiptPath,
  resolveFinanceEntityKey,
  type FinanceBookKeyScope, type FinanceBookUniqueWhere, type FinanceEntityErrorCode } from '@nessie/team-admin'

export const FINANCE_ENTITY_HEADER = 'x-nessie-finance-entity'

export type FinanceTenantScope = {
  organizationId: string
  teamId: string
  entityKey?: string
  entityId?: string | null
}

export type FinanceEntityRef = {
  entityId?: string | null
  entityKey?: string | null
}

export function extractFinanceEntityQuery(query: unknown): { entityRef?: string; rest: unknown } {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return { rest: query }
  const record = query as Record<string, unknown>
  const { entityId, entityKey, ...rest } = record
  const hasValidEntityId = typeof entityId === 'string' && entityId.trim().length > 0
  const hasValidEntityKey = typeof entityKey === 'string' && entityKey.trim().length > 0
  if (!hasValidEntityId && !hasValidEntityKey) return { rest: query }
  const sanitized = { ...rest }
  if (entityId !== undefined && !hasValidEntityId) sanitized.entityId = entityId
  if (entityKey !== undefined && !hasValidEntityKey) sanitized.entityKey = entityKey
  return {
    entityRef: hasValidEntityId ? (entityId as string).trim() : (entityKey as string).trim(),
    rest: sanitized,
  }
}

export function readFinanceEntityRef(request: {
  headers: Record<string, string | string[] | undefined>
  query?: unknown
}): string | undefined {
  const fromQuery = extractFinanceEntityQuery(request.query).entityRef
  if (fromQuery) return fromQuery
  const header = request.headers[FINANCE_ENTITY_HEADER]
  if (typeof header === 'string' && header.trim()) return header.trim()
  if (Array.isArray(header) && typeof header[0] === 'string' && header[0].trim()) return header[0].trim()
  return undefined
}

/** The rest of a request's query, and the business it names there or in its header. */
export function readFinanceEntityQuery(request: {
  headers: Record<string, string | string[] | undefined>
  query?: unknown
}): { entityRef?: string; query: unknown } {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}

export async function resolveFinanceBookScope(
  db: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string; entityKey?: string | null; entityId?: string | null },
): Promise<{ organizationId: string; teamId: string; entityKey: string; entityId: string | null }> {
  const resolved = await resolveFinanceEntityKey(db, scope, scope.entityId ?? scope.entityKey)
  return {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    entityKey: resolved.entityKey,
    entityId: resolved.entityId,
  }
}

/** The one book a request reads: the business it names, or the team's default. */
export async function financeBookScope(
  db: PrismaClient | Prisma.TransactionClient,
  tenant: { organizationId: string; teamId?: string | null },
  entityRef?: string | null,
): Promise<Required<FinanceBookKeyScope>> {
  const team = { organizationId: tenant.organizationId, teamId: tenant.teamId! }
  const { entityKey } = await resolveFinanceEntityKey(db, team, entityRef)
  return { ...team, entityKey }
}

/**
 * Which stored proposals belong to the business a request names, or to the default one when it names none.
 * One filed before proposals kept their business counts as the default business's.
 */
export async function financeBookProposalFilter(
  db: PrismaClient | Prisma.TransactionClient,
  tenant: { organizationId: string; teamId?: string | null },
  entityRef?: string,
): Promise<(proposalEntityKey: string | undefined) => boolean> {
  const named = await financeBookScope(db, tenant, entityRef)
  const usual = entityRef ? await financeBookScope(db, tenant) : named
  return proposalEntityKey => (proposalEntityKey ?? usual.entityKey) === named.entityKey
}
