import { z } from 'zod'

const Id = z.string().uuid()
/** A source chosen through its existing human reader, never an organisation file search. */
export const FinanceDraftEvidenceSourceSchema = z.object({
  kind: z.enum(['message', 'email', 'clients_message', 'ticket', 'executor_command']), id: Id,
}).strict()
export type FinanceDraftEvidenceSource = z.infer<typeof FinanceDraftEvidenceSourceSchema>
export const FinanceDraftFileMetadataSchema = z.object({ id: Id,
  filename: z.string().min(1).max(1000), mime: z.string().min(1).max(255),
  sizeBytes: z.string().regex(/^(0|[1-9][0-9]*)$/).max(30) }).strict()
export type FinanceDraftFileMetadata = z.infer<typeof FinanceDraftFileMetadataSchema>
export const FinanceDraftEvidenceQuerySchema = z.object({ requestId: Id,
  source: FinanceDraftEvidenceSourceSchema,
  // References come from an existing source reader. They confer no rights.
  attachmentIds: z.array(Id).min(1).max(100).refine(ids => new Set(ids).size === ids.length),
  search: z.string().trim().max(120).default(''), page: z.number().int().min(0).max(99).default(0),
  pageSize: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]).default(25),
}).strict()
export type FinanceDraftEvidenceQuery = z.infer<typeof FinanceDraftEvidenceQuerySchema>
export const FinanceDraftEvidencePageSchema = z.object({ requestId: Id,
  scope: z.object({ organizationId: Id, teamId: Id, actorId: Id }).strict(),
  source: FinanceDraftEvidenceSourceSchema, search: z.string().max(120),
  page: z.number().int().min(0).max(99),
  pageSize: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]),
  files: z.array(FinanceDraftFileMetadataSchema).max(100), total: z.number().int().min(0).max(100),
  coverage: z.literal('provided_source_files'),
}).strict()
export type FinanceDraftEvidencePage = z.infer<typeof FinanceDraftEvidencePageSchema>
