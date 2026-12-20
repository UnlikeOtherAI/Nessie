import type { Prisma, PrismaClient } from '@prisma/client'

export const DEFAULT_FINANCE_ENTITY_KEY = 'default'

export type FinanceTenantScope = {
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

export function financeBookKeyWhere(scope: FinanceTenantScope): FinanceBookUniqueWhere {
  return {
    organizationId_teamId_entityKey: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityKey: scope.entityKey ?? DEFAULT_FINANCE_ENTITY_KEY,
    },
  }
}

export async function resolveFinanceEntityKey(
  db: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  entityId?: string | null,
): Promise<{ entityKey: string; entityId: string | null }> {
  if (!entityId) {
    const defaultEntity = await db.financeEntity.findFirst({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, isDefault: true, archivedAt: null },
      select: { id: true, bookKey: true },
    })
    return {
      entityKey: defaultEntity?.bookKey ?? DEFAULT_FINANCE_ENTITY_KEY,
      entityId: defaultEntity?.id ?? null,
    }
  }
  const entity = await db.financeEntity.findFirst({
    where: { id: entityId, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { id: true, bookKey: true },
  })
  if (!entity) {
    throw new FinanceEntityError('not_found')
  }
  return { entityKey: entity.bookKey, entityId: entity.id }
}

export class FinanceEntityError extends Error {
  constructor(public readonly code: 'not_found' | 'conflict' | 'invalid') {
    super(`finance_entity_${code}`)
  }
}
