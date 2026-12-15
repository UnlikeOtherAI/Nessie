import { resolveKnowledgeSpaceTeamId } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { completeLedgerAttribution, type LedgerAttribution } from '@nessie/runtime'
import { KnowledgeInferenceOriginSchema, type KnowledgeInferenceOrigin } from '@nessie/schemas'
import { z } from 'zod'

import type { SpreadsheetWriteActor } from './deps.js'

const HeadOriginSchema = z.object({
  organizationId: z.string().uuid(),
  seq: z.number().int().nonnegative(),
  origin: KnowledgeInferenceOriginSchema,
})

type PageScope = { organizationId: string; teamId: string | null }

/** Document visibility fields do not identify the space's owning team. */
export const spreadsheetInferenceScope = async (
  tx: Prisma.TransactionClient,
  page: { organizationId: string; spaceId: string },
): Promise<PageScope> => ({
  organizationId: page.organizationId,
  teamId: await resolveKnowledgeSpaceTeamId(tx, page),
})

/** Captured admission, never a user/session reconstructed from workbook IDs. */
export const captureSpreadsheetInferenceOrigin = (input: {
  attribution?: LedgerAttribution
  actor: SpreadsheetWriteActor
  page: PageScope
  seq: number
}): z.infer<typeof HeadOriginSchema> | null => {
  if (!input.attribution?.uoaIdentity) return null
  const attribution = completeLedgerAttribution(input.attribution, 'spreadsheet-indexer')
  if (attribution.organizationId !== input.page.organizationId
    || attribution.teamId !== input.page.teamId
    || (input.actor.type === 'user' && (attribution.userId !== input.actor.id
      || attribution.actorType !== 'user' || attribution.actorId !== input.actor.id))
    || (input.actor.type === 'agent' && (attribution.agentId !== input.actor.id
      || attribution.runId !== input.actor.runId
      || (attribution.actorType === 'agent' && attribution.actorId !== input.actor.id)
      || (attribution.actorType === 'user' && attribution.actorId !== attribution.userId)))) {
    throw new Error('Spreadsheet inference origin does not match the admitted write')
  }
  return HeadOriginSchema.parse({
    organizationId: attribution.organizationId,
    seq: input.seq,
    origin: {
      actorId: attribution.actorId ?? input.actor.id,
      actorType: attribution.actorType ?? input.actor.type,
      agentId: attribution.agentId,
      correlationId: attribution.correlationId ?? undefined,
      requestId: attribution.requestId,
      runId: attribution.runId,
      systemComponent: attribution.systemComponent ?? undefined,
      teamId: attribution.teamId,
      uoaIdentity: attribution.uoaIdentity,
      userId: attribution.userId,
    },
  })
}

/** The origin and rendered workbook must have been read at one locked head. */
export const readSpreadsheetInferenceOrigin = (
  value: unknown, page: PageScope, seq: number,
): KnowledgeInferenceOrigin | undefined => {
  if (value === null || value === undefined) return undefined
  const parsed = HeadOriginSchema.parse(value)
  if (parsed.organizationId !== page.organizationId || parsed.origin.teamId !== page.teamId
    || parsed.seq !== seq) {
    throw new Error('Spreadsheet inference origin does not match the saved head')
  }
  return parsed.origin
}
