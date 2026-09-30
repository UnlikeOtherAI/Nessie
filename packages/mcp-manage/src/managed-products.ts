import type { Prisma, PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'

const DEEP_WATER_PRODUCT_SLUG = 'deep-water'
/** Reserved code descriptors, minted only by fixed descriptor ingress. */
export const MANAGED_PRODUCT_SLUGS = [DEEP_WATER_PRODUCT_SLUG, 'deepsignal', 'deep-crm'] as const

export type ManagedIntegrationCatalogRecord = {
  name: string
  organizationId: string | null
  visibility: string
  dataKind: string | null
  controlProvenanceDigest: string | null
}
export const managedIntegrationCatalogSelect = { name: true, organizationId: true, visibility: true,
  dataKind: true, controlProvenanceDigest: true } as const

/** No protected IntegratedProduct join or caller-projected link can confer this lifecycle. */
export const isManagedIntegrationCatalogRecord = (catalog: ManagedIntegrationCatalogRecord): boolean =>
  catalog.organizationId === null && catalog.visibility === 'public'
  && catalog.dataKind === 'PLATFORM_DESCRIPTOR'
  && /^[0-9a-f]{64}$/.test(catalog.controlProvenanceDigest ?? '')
  && MANAGED_PRODUCT_SLUGS.some((slug) => catalog.name === slug)

/** A compiled descriptor selector; the database proves immutable fixed ingress. */
export const managedCatalogDescriptorWhere = (
  slug: (typeof MANAGED_PRODUCT_SLUGS)[number],
): Prisma.McpCatalogEntryWhereInput => ({ name: slug, organizationId: null, visibility: 'public',
  dataKind: 'PLATFORM_DESCRIPTOR', controlProvenanceDigest: { not: null } })

const managedCatalogEntry = async (prisma: PrismaClient, id: string, onlyDeepWater = false): Promise<boolean> => {
  await freshTeamAuthority()
  const entry = await prisma.mcpCatalogEntry.findFirst({ where: { id }, select: managedIntegrationCatalogSelect })
  await freshTeamAuthority()
  return Boolean(entry && isManagedIntegrationCatalogRecord(entry)
    && (!onlyDeepWater || entry.name === DEEP_WATER_PRODUCT_SLUG))
}
const managedInstance = async (
  prisma: PrismaClient, organizationId: string, instanceId: string, onlyDeepWater = false,
): Promise<boolean> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId) throw new TeamScopeError()
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id: instanceId, organizationId, teamId: original.scope.teamId },
    select: { catalogEntry: { select: managedIntegrationCatalogSelect } },
  })
  await freshTeamAuthority()
  return Boolean(instance && isManagedIntegrationCatalogRecord(instance.catalogEntry)
    && (!onlyDeepWater || instance.catalogEntry.name === DEEP_WATER_PRODUCT_SLUG))
}
export const isManagedDeepWaterInstance = (prisma: PrismaClient, organizationId: string, instanceId: string) =>
  managedInstance(prisma, organizationId, instanceId, true)
export const isManagedIntegrationInstance = (prisma: PrismaClient, organizationId: string, instanceId: string) =>
  managedInstance(prisma, organizationId, instanceId)
export const isManagedDeepWaterCatalogEntry = (prisma: PrismaClient, catalogEntryId: string) =>
  managedCatalogEntry(prisma, catalogEntryId, true)
export const isManagedIntegrationCatalogEntry = (prisma: PrismaClient, catalogEntryId: string) =>
  managedCatalogEntry(prisma, catalogEntryId)

/** Product-bound first-party credentials are never editable by generic connector lifecycle. */
export const assertCatalogLifecycleIsUserManaged = async (
  prisma: PrismaClient, catalogEntryId: string,
): Promise<void> => {
  if (await isManagedIntegrationCatalogEntry(prisma, catalogEntryId)) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.MANAGED_BY_INTEGRATION,
      'This first-party connector lifecycle is managed by its product.')
  }
}
