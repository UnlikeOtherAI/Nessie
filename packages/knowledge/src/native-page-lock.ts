import { Prisma } from '@prisma/client'

/** Serialize version creation and publication before either reads the current base/latest pointer. */
export const lockNativePage = async (
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>, organizationId: string, pageId: string,
  mode: 'share' | 'update' = 'update',
): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM knowledge_pages
    WHERE id = ${pageId}::uuid AND organization_id = ${organizationId}::uuid AND deleted_at IS NULL
    ${mode === 'share' ? Prisma.sql`FOR SHARE` : Prisma.sql`FOR UPDATE`}
  `)
}
