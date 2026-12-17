import type { Prisma } from '@prisma/client'

/** A retained draft can share a display number with its successor. */
export const currentVersionOrder = [
  { versionNumber: 'desc' },
  { draftRevision: 'desc' },
] satisfies Prisma.KnowledgePageVersionOrderByWithRelationInput[]
