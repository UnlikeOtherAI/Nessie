import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { McpCatalogEntryRow } from '../src/index.js'

// ─── In-memory catalog stub ─────────────────────────────────────────────────
//
// A small generic stub that matches Prisma `where` clauses field-by-field
// (including `OR`) so the visibility/ownership predicates the service builds
// exercise the same logic they would against Postgres.

export const USER_A = '00000000-0000-4000-8000-0000000000a1'
export const USER_B = '00000000-0000-4000-8000-0000000000b2'
export const ADMIN = '00000000-0000-4000-8000-0000000000c3'
export const ORG_A = '00000000-0000-4000-8000-00000000000a'

export const actorCtx = (
  actorId: string,
  roles: string[] = [],
): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId, roles },
    tenant: { organizationId: ORG_A },
  }) as unknown as AuthorizedActionContext

export const makeRow = (overrides: Partial<McpCatalogEntryRow> = {}): McpCatalogEntryRow => ({
  id: overrides.id ?? 'entry-1',
  organizationId: overrides.organizationId ?? ORG_A,
  name: overrides.name ?? 'demo-server',
  label: overrides.label ?? 'Demo Server',
  description: overrides.description ?? '',
  protocol: overrides.protocol ?? 'http',
  authMethod: overrides.authMethod ?? 'none',
  authConfig: overrides.authConfig ?? { method: 'none' },
  defaultTransportConfig: overrides.defaultTransportConfig ?? {},
  iconUrl: overrides.iconUrl ?? null,
  vendor: overrides.vendor ?? null,
  sourceUrl: overrides.sourceUrl ?? null,
  signature: overrides.signature ?? null,
  status: overrides.status ?? 'draft',
  visibility: overrides.visibility ?? 'private',
  ownerUserId: overrides.ownerUserId ?? USER_A,
  submittedAt: overrides.submittedAt ?? null,
  reviewedAt: overrides.reviewedAt ?? null,
  reviewedBy: overrides.reviewedBy ?? null,
  rejectionReason: overrides.rejectionReason ?? null,
  createdBy: overrides.createdBy ?? USER_A,
  createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
  updatedAt: overrides.updatedAt ?? new Date('2026-01-01T00:00:00Z'),
})

const matchesWhere = (row: McpCatalogEntryRow, where: Record<string, unknown>): boolean => {
  for (const [key, value] of Object.entries(where)) {
    if (key === 'appSource') continue
    if (key === 'defaultTransportConfig' && typeof value === 'object' && value !== null && 'equals' in value) {
      if (JSON.stringify(row.defaultTransportConfig) !== JSON.stringify(value.equals)) return false
      continue
    }
    if (key === 'OR') {
      const ok = (value as Array<Record<string, unknown>>).some((clause) =>
        matchesWhere(row, clause),
      )
      if (!ok) return false
      continue
    }
    if ((row as unknown as Record<string, unknown>)[key] !== value) return false
  }
  return true
}

type CatalogStub = { prisma: PrismaClient; rows: Map<string, McpCatalogEntryRow> }

export const makeStub = (
  initial: McpCatalogEntryRow[],
  superAdminIds: string[] = [],
  source: 'custom' | 'mcp_registry' | 'nessie' = 'custom',
): CatalogStub => {
  const rows = new Map(initial.map((row) => [row.id, row]))
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ superAdmin: superAdminIds.includes(where.id) }),
    },
    mcpCatalogEntry: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = rows.get(where.id)
        return row ? { ...row, appSource: source } : null
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        [...rows.values()].find((row) => matchesWhere(row, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        [...rows.values()].filter((row) => matchesWhere(row, where ?? {})),
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: Record<string, unknown>
      }) => {
        const existing = rows.get(where.id)
        if (!existing) throw new Error(`row ${where.id} missing`)
        const next = { ...existing, ...data } as McpCatalogEntryRow
        rows.set(where.id, next)
        return next
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>
        data: Record<string, unknown>
      }) => {
        const matched = [...rows.values()].filter((row) => matchesWhere(row, where))
        for (const row of matched) rows.set(row.id, { ...row, ...data } as McpCatalogEntryRow)
        return { count: matched.length }
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = makeRow(data as Partial<McpCatalogEntryRow>)
        const id = (data.id as string | undefined) ?? `entry-${rows.size + 1}`
        const next = { ...row, id }
        rows.set(id, next)
        return next
      },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, rows }
}
