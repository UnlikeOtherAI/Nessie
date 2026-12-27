import type { Prisma, PrismaClient } from '@prisma/client'

/** The book key of a team that keeps no named businesses, and of the business that adopted those books. */
export const DEFAULT_FINANCE_ENTITY_KEY = 'default'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

/**
 * Where the app shows one receipt. It names the business, so the link still opens there once another is the
 * default.
 */
export function financeReceiptPath(receiptId: string, entityId: string | null): string {
  return `/finance/live/cash/receipts/${encodeURIComponent(receiptId)}`
    + (entityId ? `?entityId=${encodeURIComponent(entityId)}` : '')
}

/**
 * The one resolver of a team's Finance business: the one `entityRef` names (id, book key or slug), or the
 * team's default. An archived business is not found, unless the caller only matches a record it already holds.
 */
export async function resolveFinanceEntityKey(
  db: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  entityRef?: string | null,
  { includeArchived = false }: { includeArchived?: boolean } = {},
): Promise<{ entityKey: string; entityId: string | null }> {
  const team = { organizationId: scope.organizationId, teamId: scope.teamId }
  const ref = entityRef?.trim() || null
  if (!ref) {
    const defaultEntity = await db.financeEntity.findFirst({
      where: { ...team, isDefault: true, archivedAt: null },
      select: { id: true, bookKey: true },
    })
    if (defaultEntity) {
      return { entityKey: defaultEntity.bookKey, entityId: defaultEntity.id }
    }
    const earliestActive = await db.financeEntity.findFirst({
      where: { ...team, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, bookKey: true },
    })
    if (earliestActive) {
      return { entityKey: earliestActive.bookKey, entityId: earliestActive.id }
    }
    const totalEntities = await db.financeEntity.count({ where: team })
    if (totalEntities === 0) {
      return { entityKey: DEFAULT_FINANCE_ENTITY_KEY, entityId: null }
    }
    throw new FinanceEntityError('not_found')
  }
  const select = { id: true, bookKey: true, archivedAt: true } as const
  // An id or book key belongs to one business for good. A slug is tried only when neither matches, so the
  // key of an archived business never reaches another one that uses the same word as its slug.
  const entity = await db.financeEntity.findFirst({
    where: { ...team, OR: [...(UUID_RE.test(ref) ? [{ id: ref }] : []), { bookKey: ref }] },
    select,
  }) ?? await db.financeEntity.findFirst({ where: { ...team, slug: ref }, select })
  if (!entity && ref === DEFAULT_FINANCE_ENTITY_KEY && await db.financeEntity.count({ where: team }) === 0) {
    return { entityKey: DEFAULT_FINANCE_ENTITY_KEY, entityId: null }
  }
  if (!entity || (entity.archivedAt && !includeArchived)) throw new FinanceEntityError('not_found')
  return { entityKey: entity.bookKey, entityId: entity.id }
}
