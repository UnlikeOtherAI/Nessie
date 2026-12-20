import type { Prisma, PrismaClient } from '@prisma/client'

export const DEFAULT_FINANCE_ENTITY_KEY = 'default'
export const FINANCE_ENTITY_HEADER = 'x-nessie-finance-entity'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

export type FinanceBookKeyScope = {
  organizationId: string
  teamId: string
  entityKey?: string
}

export type FinanceBookUniqueWhere = {
  organizationId_teamId_entityKey: {
    organizationId: string
    teamId: string
    entityKey: string
  }
}

export function financeBookKeyWhere(scope: FinanceBookKeyScope): FinanceBookUniqueWhere {
  const unresolvedEntityId = (scope as { entityId?: string | null }).entityId
  if (unresolvedEntityId && !scope.entityKey) {
    throw new FinanceEntityError('invalid')
  }
  return {
    organizationId_teamId_entityKey: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityKey: scope.entityKey ?? DEFAULT_FINANCE_ENTITY_KEY,
    },
  }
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

export async function resolveFinanceEntityKey(
  db: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  entityRef?: string | null,
): Promise<{ entityKey: string; entityId: string | null }> {
  const ref = entityRef?.trim() || null
  if (!ref) {
    const defaultEntity = await db.financeEntity.findFirst({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, isDefault: true, archivedAt: null },
      select: { id: true, bookKey: true },
    })
    if (defaultEntity) {
      return { entityKey: defaultEntity.bookKey, entityId: defaultEntity.id }
    }
    const earliestActive = await db.financeEntity.findFirst({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, bookKey: true },
    })
    if (earliestActive) {
      return { entityKey: earliestActive.bookKey, entityId: earliestActive.id }
    }
    const totalEntities = await db.financeEntity.count({
      where: { organizationId: scope.organizationId, teamId: scope.teamId },
    })
    if (totalEntities === 0) {
      return { entityKey: DEFAULT_FINANCE_ENTITY_KEY, entityId: null }
    }
    throw new FinanceEntityError('not_found')
  }
  const where: Prisma.FinanceEntityWhereInput = UUID_RE.test(ref)
    ? {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        archivedAt: null,
        OR: [{ id: ref }, { bookKey: ref }, { slug: ref }],
      }
    : {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        archivedAt: null,
        OR: [{ bookKey: ref }, { slug: ref }],
      }
  const entity = await db.financeEntity.findFirst({
    where,
    select: { id: true, bookKey: true },
  })
  if (!entity) {
    if (ref === DEFAULT_FINANCE_ENTITY_KEY) {
      const entityCount = await db.financeEntity.count({
        where: { organizationId: scope.organizationId, teamId: scope.teamId },
      })
      if (entityCount === 0) {
        return { entityKey: DEFAULT_FINANCE_ENTITY_KEY, entityId: null }
      }
    }
    throw new FinanceEntityError('not_found')
  }
  return { entityKey: entity.bookKey, entityId: entity.id }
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

export type FinanceEntityErrorCode =
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'currency_locked'
  | 'unsupported_entity_kind'

export class FinanceEntityError extends Error {
  constructor(public readonly code: FinanceEntityErrorCode) {
    super(
      code === 'currency_locked'
        ? 'entity_currency_locked'
        : code === 'unsupported_entity_kind'
          ? 'unsupported_entity_kind'
          : `finance_entity_${code}`,
    )
  }
}
