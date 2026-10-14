import type { Prisma, PrismaClient } from '@prisma/client'
import { mapPage, pageInclude } from './native-mappers.js'
import type { KnowledgePageRecord } from './types.js'

export const fetchPage = async (
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  pageId: string,
): Promise<KnowledgePageRecord | null> => {
  const page = await client.knowledgePage.findFirst({
    where: { id: pageId, organizationId, deletedAt: null },
    include: pageInclude,
  })
  return page ? mapPage(page) : null
}

