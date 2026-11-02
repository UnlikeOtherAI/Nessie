import type { PrismaClient } from '@prisma/client'
import { syncOwnedCatalog, type OwnedCatalogSyncResult } from '@nessie/mcp-manage'

/** Shared importer owns successful-run freshness, transaction lock and retry admission. */
export const maybeSyncRegistry = (prisma: PrismaClient): Promise<OwnedCatalogSyncResult> =>
  syncOwnedCatalog(prisma)