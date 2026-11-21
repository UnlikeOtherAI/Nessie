import { z } from 'zod'
import { KnowledgeHomeSchema, KnowledgeRootSpaceSchema, KnowledgeSharedRowSchema } from './knowledge-finder.js'
import { KnowledgePageSummarySchema } from './knowledge-page-summary.js'
import { KnowledgeSpaceResponseSchema } from '@nessie/executor-protocol/knowledge'

/** One current, entitled metadata row; never a document body or whole tree. */
export const KnowledgeDirectoryPageSchema = z.object({
  page: KnowledgePageSummarySchema,
  home: KnowledgeHomeSchema,
  shared: KnowledgeSharedRowSchema.nullable(),
  listInSpace: z.boolean(),
  canEditSharedPage: z.boolean().optional(),
})
export type KnowledgeDirectoryPage = z.infer<typeof KnowledgeDirectoryPageSchema>
export const KnowledgeDirectorySpaceSchema = z.object({
  space: KnowledgeSpaceResponseSchema,
  root: KnowledgeRootSpaceSchema,
  rootKind: z.enum(['personal', 'project', 'shared', 'agent']),
})
export type KnowledgeDirectorySpace = z.infer<typeof KnowledgeDirectorySpaceSchema>
