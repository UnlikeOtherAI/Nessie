import { Prisma, type PrismaClient } from '@prisma/client'
import { catalogContentDigest } from '@nessie/runtime'
import { toJsonRecord } from '../mcp-catalog-guards.js'
import type { AppCapabilityDiscovery } from './app-capabilities.js'

const same = (left: unknown, right: unknown): boolean =>
  catalogContentDigest({ format: 1, subjectKind: 'mcp_app', metadata: { value: left ?? null },
    documents: [], dependenciesComplete: true }) === catalogContentDigest({ format: 1,
    subjectKind: 'mcp_app', metadata: { value: right ?? null }, documents: [], dependenciesComplete: true })

/** Ordinary account metadata can invalidate global evidence, but can never replace it with private content. */
export const invalidateChangedAppCapabilities = async (
  prisma: Pick<PrismaClient, 'mcpCatalogEntry'>, id: string,
  discovery: Pick<AppCapabilityDiscovery, 'descriptors' | 'resources' | 'prompts' | 'resourceTemplates'>,
): Promise<void> => {
  const row = await prisma.mcpCatalogEntry.findFirst({ where: { id }, select: { contentCapabilitySnapshot: true } })
  if (!row?.contentCapabilitySnapshot) return
  const capture = toJsonRecord(row.contentCapabilitySnapshot)
  const changed = discovery.descriptors !== null && !same(capture.tools, discovery.descriptors)
    || discovery.resources != null && !same(capture.resources, discovery.resources)
    || discovery.prompts != null && !same(capture.prompts, discovery.prompts)
    || discovery.resourceTemplates != null && !same(capture.resourceTemplates, discovery.resourceTemplates)
  if (!changed) return
  await prisma.mcpCatalogEntry.updateMany({ where: { id,
    contentCapabilitySnapshot: { equals: row.contentCapabilitySnapshot as Prisma.InputJsonValue },
  }, data: { contentCapabilitySnapshot: Prisma.DbNull, activeContentReviewId: null, endorsedDigest: null,
    curationRevision: { increment: 1 } } })
}
