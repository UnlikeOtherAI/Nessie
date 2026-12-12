import { Prisma } from '@prisma/client'
import { parseOutreachRenderings, type OutreachRenderingEntry } from '@nessie/db'
import {
  ClientLanguageTagSchema,
  OutreachAudienceDefinitionSchema,
  OutreachSkippedSchema,
  type OutreachAudienceDefinition,
} from '@nessie/schemas'
import { z } from 'zod'

import { outreachBatchNotFound, type OutreachDb, type OutreachTeamScope } from './errors.js'

/**
 * The one way a batch row is found: by its id inside the caller's team, so
 * another team's batch answers exactly as a missing one does
 * (docs/standards/team-model.md → "The team is the data boundary").
 */

export const outreachBatchInclude = {
  endpoint: { select: { address: true, id: true, label: true, provider: true, status: true, teamId: true } },
} satisfies Prisma.OutreachBatchInclude

export type OutreachBatchRow = Omit<
  Prisma.OutreachBatchGetPayload<{ include: typeof outreachBatchInclude }>,
  'renderings'
> & {
  renderings: OutreachRenderingEntry[]
}

export const outreachBatchWhere = (scope: OutreachTeamScope, id: string): Prisma.OutreachBatchWhereInput =>
  ({ id, organizationId: scope.organizationId, teamId: scope.teamId })

/** The batches an agent reads: those leaving from a Clients channel it was added to, and those it proposed. */
export const outreachAgentBatchWhere = (
  input: { agentId: string; endpointIds: readonly string[] },
): Prisma.OutreachBatchWhereInput => ({
  OR: [{ endpointId: { in: [...input.endpointIds] } }, { proposedByAgentId: input.agentId }],
})

export const loadOutreachBatch = async (db: OutreachDb, scope: OutreachTeamScope, id: string):
Promise<OutreachBatchRow> => {
  const row = await db.outreachBatch.findFirst({ where: outreachBatchWhere(scope, id), include: outreachBatchInclude })
  if (!row) throw outreachBatchNotFound()
  return { ...row, renderings: parseOutreachRenderings(row.renderings) }
}

/**
 * The batch with its row held for the transaction. Everything that moves a
 * batch between states reads it this way, so two of them never act on it at
 * once; a recipient row is always locked after its batch's, never before.
 */
export const lockOutreachBatch = async (tx: Prisma.TransactionClient, scope: OutreachTeamScope, id: string):
Promise<OutreachBatchRow> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM outreach_batches
     WHERE id = ${id}::uuid AND organization_id = ${scope.organizationId}::uuid AND team_id = ${scope.teamId}::uuid
       FOR UPDATE
  `)
  return loadOutreachBatch(tx, scope, id)
}

export const outreachAudienceDefinition = (row: Pick<OutreachBatchRow, 'audience'>): OutreachAudienceDefinition =>
  OutreachAudienceDefinitionSchema.parse(row.audience)

export const outreachBatchFields = (row: Pick<OutreachBatchRow, 'fields'>): Record<string, string> => {
  const parsed = z.record(z.string()).safeParse(row.fields)
  return parsed.success ? parsed.data : {}
}

/** Where the reading of a list or of the named people has got to. */
export const OutreachAudiencePositionSchema = z.object({
  /** A list member's place; null before the first. */
  after: z.object({ addedAt: z.string().datetime(), id: z.string().uuid() }).strict().nullable(),
  /** How many of the named records or addresses were read. */
  offset: z.number().int().nonnegative(),
}).strict()
export type OutreachAudiencePosition = z.infer<typeof OutreachAudiencePositionSchema>

export const OutreachAudienceProgressSchema = OutreachAudiencePositionSchema.extend({
  /** The CRM a list's members are read under; a member under another is nobody. */
  authorityId: z.string().uuid().nullable(),
  /** Who the people were read as: a send is admitted only on the audience its own presser read. */
  byUserId: z.string().uuid(),
  /** How the list stood when its reading began. */
  list: z.object({ latestAt: z.string().datetime().nullable(), members: z.number().int().nonnegative() }).strict(),
  looked: z.number().int().nonnegative(),
  skipped: OutreachSkippedSchema,
  total: z.number().int().nonnegative(),
  /** The languages the recipients so far are in, with how many each. */
  languages: z.record(ClientLanguageTagSchema, z.number().int().nonnegative()),
}).strict()
export type OutreachAudienceProgress = z.infer<typeof OutreachAudienceProgressSchema>

export const outreachAudienceProgress = (row: Pick<OutreachBatchRow, 'audienceProgress'>):
OutreachAudienceProgress | null => {
  const parsed = OutreachAudienceProgressSchema.safeParse(row.audienceProgress)
  return parsed.success ? parsed.data : null
}
