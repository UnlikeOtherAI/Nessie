import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'

/** Registry records and a transactional in-memory catalogue preserving explicit field ownership. */
export type Row = Record<string, unknown>

export const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, expected]) => {
    if (expected && typeof expected === 'object' && 'not' in expected) {
      return row[key] !== (expected as { not: unknown }).not
    }
    return row[key] === expected
  })

export const createFakePrisma = (): {
  prisma: PrismaClient
  entries: Row[]
  runs: Row[]
} => {
  const entries: Row[] = []
  const runs: Row[] = []
  const prisma = {
    mcpCatalogEntry: {
      create: async ({ data }: { data: Row }) => {
        const row = {
          id: `app-${entries.length + 1}`,
          iconAttachmentId: null,
          iconResolvedAt: null,
          curatedFields: [],
          curationRevision: 0,
          ...data,
        }
        entries.push(row)
        return row
      },
      findFirst: async ({ where }: { where: Row }) =>
        entries.find((row) => matches(row, where)) ?? null,
      findUnique: async ({ where }: { where: Row }) =>
        entries.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: { where: Row }) =>
        entries.filter((row) => matches(row, where)),
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = entries.find((entry) => entry.id === where.id)
        assert.ok(row, 'update targeted a row that exists')
        const increment = data.curationRevision as { increment?: number } | undefined
        Object.assign(row, data, increment?.increment ? {
          curationRevision: Number(row.curationRevision ?? 0) + increment.increment,
        } : {})
        return row
      },
    },
    $queryRaw: async () => [],
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(prisma),
    mcpRegistrySyncRun: {
      create: async ({ data }: { data: Row }) => {
        const row = { id: `run-${runs.length + 1}`, ...data }
        runs.push(row)
        return row
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = runs.find((entry) => entry.id === where.id)
        assert.ok(row, 'run update targeted a row that exists')
        Object.assign(row, data)
        return row
      },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, entries, runs }
}

export const record = (
  server: Record<string, unknown>,
  meta: Record<string, unknown> = {},
): unknown => ({
  server: {
    name: 'io.github.acme/notion-mcp',
    description: 'Search, read and update pages in your Notion workspace.',
    version: '1.0.0',
    remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/mcp' }],
    ...server,
  },
  _meta: {
    'io.modelcontextprotocol.registry/official': {
      status: 'active',
      isLatest: true,
      updatedAt: '2026-03-04T12:30:00Z',
      ...meta,
    },
  },
})

/** One page, then done — the cursor is absent, which is the last page. */
export const pageOf = (servers: unknown[]): typeof fetch =>
  (async () =>
    new Response(JSON.stringify({ servers, metadata: { count: servers.length } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch

/** As Nessie's app manifest sync writes it: instance-global, public, no registry name. */
export const seededRow = (url: string, overrides: Row = {}): Row => ({
  id: 'seed-context7',
  organizationId: null,
  name: 'context7',
  label: 'Context7',
  description: 'Up-to-date code documentation and examples for libraries.',
  vendor: 'Upstash',
  sourceUrl: 'https://github.com/upstash/context7',
  displayName: null,
  shortDescription: null,
  websiteUrl: null,
  documentationUrl: null,
  repositoryUrl: null,
  primaryCategory: 'other',
  categories: [],
  tags: [],
  aliases: [],
  trustLevel: 'unknown',
  defaultTransportConfig: { transport: 'http', url },
  moderationState: 'curated',
  appSource: 'nessie',
  visibility: 'public',
  status: 'published',
  registryName: null,
  upstream: {},
  ...overrides,
})

export const allowAll = async (): Promise<void> => undefined

