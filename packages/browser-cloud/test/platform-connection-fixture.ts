import assert from 'node:assert/strict'
import type { Prisma, PrismaClient } from '@prisma/client'

/** Simulate installation configuration with this fixture's own row. Other suites
 * may share the database, so no test creates or mutates its global singleton. */
export const platformConnectionFixture = (prisma: PrismaClient, scope: {
  organizationId: string; teamId: string
}): PrismaClient => {
  const where = (input: Prisma.CloudBrowserConnectionWhereInput = {}) => {
    if (input.scope !== 'platform') return input
    assert.equal(input.organizationId, null, 'production lookup must use installation custody')
    return { ...input, organizationId: scope.organizationId, scope: 'team' as const, teamId: scope.teamId }
  }
  return prisma.$extends({ query: { cloudBrowserConnection: {
    findFirst: async ({ args, query }) => {
      const row = await query({ ...args, where: where(args.where) })
      return row && args.where?.scope === 'platform' ? { ...row, scope: 'platform', organizationId: null } : row
    },
    findMany: async ({ args, query }) => {
      const rows = await query({ ...args, where: where(args.where) })
      return args.where?.scope === 'platform'
        ? rows.map(row => ({ ...row, scope: 'platform', organizationId: null })) : rows
    },
  } } }) as unknown as PrismaClient
}
