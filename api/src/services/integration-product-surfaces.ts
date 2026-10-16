import type { PrismaClient } from '@prisma/client'
import { ProductSurfaceDirectoryEntrySchema } from '@nessie/schemas'
import { getIntegrationPluginManifest } from './integration-plugin-manifests.js'
import { integratedProductReadQuery, type ProductReadScope } from './integration-product-query.js'

type SurfaceCatalogueRow = {
  slug: string; name: string; summary: string; capabilities: string[] | null;
  account_status: string | null; team_enablement_enabled: boolean | null;
  mcp_instance_lifecycle_state: string | null;
}

/** Activation facts only; account profiles, metadata and full manifests stay off this read. */
export const listProductSurfaceDirectory = async (prisma: PrismaClient, scope: ProductReadScope) => {
  const rows = await prisma.$queryRaw<SurfaceCatalogueRow[]>(integratedProductReadQuery(scope, true))
  return rows.map((row) => ProductSurfaceDirectoryEntrySchema.parse({
    slug: row.slug, name: row.name, summary: row.summary, capabilities: row.capabilities ?? [],
    accountLink: row.account_status ? { status: row.account_status } : null,
    teamEnablement: row.team_enablement_enabled === null ? null : { enabled: row.team_enablement_enabled },
    mcpInstallation: row.mcp_instance_lifecycle_state ? { lifecycleState: row.mcp_instance_lifecycle_state } : null,
    surfaces: getIntegrationPluginManifest(row.slug)?.surfaces ?? [],
  }))
}
