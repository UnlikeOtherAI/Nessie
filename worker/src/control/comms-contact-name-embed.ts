import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { attributionFromActorContext, type LedgerAttribution, type ModelClient } from '@nessie/runtime'
import {
  COMMS_CONTACT_JUDGE_TOPIC,
  commsContactJudgeJobKey,
  EMBEDDING_DIMENSIONS,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  redactDetectedSecrets,
  type AuthorizedActionContext,
  type CommsContactJobOrigin,
  type CommsContactNameEmbedJobPayload,
} from '@nessie/schemas'
import {
  CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE,
  contactNameContentHash,
} from '@nessie/team-admin'

/**
 * A contact identity's sender-name projection
 * (contact-identities/suggestions.md §6.2), under the embeddings standard: the
 * row pins the label's hash and the model, the source is rechecked before any
 * write, detected secrets are redacted before inference, and a signing
 * deployment skips a claim that carries no session identity rather than
 * inventing one. Once the vector is written the judge is enqueued for the
 * identity with the same origin.
 */

type NameEmbedDeps = {
  /** True when every Ledger call is signed, and so refused without a session identity. */
  ledgerSigningConfigured?: boolean
  modelClient: Pick<ModelClient, 'embedMany' | 'embeddingModel'>
  prisma: PrismaClient
}

/**
 * The actor a contact job acts as: the origin's person when it has one, else
 * the platform. Both contact jobs build their Ledger attribution from it
 * through `attributionFromActorContext`, so a captured UOA identity always
 * travels with the call.
 */
export const commsContactJobActorContext = (input: {
  organizationId: string
  teamId: string
  origin?: CommsContactJobOrigin | undefined
  requestId: string
  purpose: string
}): AuthorizedActionContext => ({
  actor: input.origin
    ? { actorType: 'user', actorId: input.origin.userId, roles: ['member'] }
    : { actorType: 'service', actorId: input.purpose, roles: ['system'] },
  tenant: { organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) },
  actionContext: {
    requestId: input.requestId,
    purpose: input.purpose,
    teamId: parseTeamId(input.teamId),
    ...(input.origin ? {
      effectiveUserId: parseUserId(input.origin.userId),
      uoaIdentity: input.origin.uoaIdentity,
    } : {}),
  },
})

/** Ledger attribution for a contact job: a person's work, or the platform's. */
export const commsContactJobAttribution = (
  context: AuthorizedActionContext,
  systemComponent: string,
  hasOrigin: boolean,
): LedgerAttribution => ({
  ...attributionFromActorContext(context, { agentId: null, runId: null, systemComponent }),
  actorType: hasOrigin ? 'user' : 'system',
})

type ProjectionState = {
  status: 'indexed' | 'failed' | 'skipped'
  error: string | null
  vector: number[] | null
  model: string
}

/** Writes only while the identity still carries the label this job embedded. */
const writeProjection = (
  prisma: PrismaClient,
  payload: CommsContactNameEmbedJobPayload,
  state: ProjectionState,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const [identity] = await tx.$queryRaw<Array<{ sender_label: string | null }>>(Prisma.sql`
    SELECT sender_label FROM comms_contact_identities
    WHERE id = ${payload.identityId}::uuid AND organization_id = ${payload.organizationId}::uuid
    FOR UPDATE
  `)
  if (!identity?.sender_label || contactNameContentHash(identity.sender_label) !== payload.contentHash) {
    return false
  }
  const vector = state.vector ? `[${state.vector.join(',')}]` : null
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO comms_contact_name_embeddings (
      id, identity_id, content_hash, embedding, embedding_model, dims, status, last_error,
      created_at, updated_at
    )
    VALUES (
      ${randomUUID()}::uuid, ${payload.identityId}::uuid, ${payload.contentHash},
      ${vector}::vector, ${state.model}, ${state.vector ? EMBEDDING_DIMENSIONS : null}::int,
      ${state.status}, ${state.error}, now(), now()
    )
    ON CONFLICT (identity_id) DO UPDATE SET
      content_hash = EXCLUDED.content_hash,
      embedding = EXCLUDED.embedding,
      embedding_model = EXCLUDED.embedding_model,
      dims = EXCLUDED.dims,
      status = EXCLUDED.status,
      last_error = EXCLUDED.last_error,
      updated_at = now()
  `)
  return true
})

export const executeCommsContactNameEmbedJob = async (
  deps: NameEmbedDeps,
  payload: CommsContactNameEmbedJobPayload,
): Promise<void> => {
  const model = deps.modelClient.embeddingModel
  // A claim pinned to another model belongs to another deployment's worker.
  if (payload.embeddingModel && payload.embeddingModel !== model) return

  const identity = await deps.prisma.commsContactIdentity.findFirst({
    where: {
      id: payload.identityId,
      organizationId: payload.organizationId,
      teamId: payload.teamId,
    },
    select: { senderLabel: true },
  })
  if (!identity?.senderLabel || contactNameContentHash(identity.senderLabel) !== payload.contentHash) return

  const safeLabel = redactDetectedSecrets(identity.senderLabel.normalize('NFC')).trim()
  if (!safeLabel) {
    await writeProjection(deps.prisma, payload, { status: 'skipped', error: null, vector: null, model })
    return
  }
  // No retry can supply a session identity a sweep never had; the viewer's
  // read claims this again with theirs.
  if (deps.ledgerSigningConfigured && !payload.origin) {
    await writeProjection(deps.prisma, payload, {
      status: 'skipped', error: CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE, vector: null, model,
    })
    return
  }

  const context = commsContactJobActorContext({
    organizationId: payload.organizationId,
    teamId: payload.teamId,
    origin: payload.origin,
    requestId: `comms-contact-name-embed:${payload.identityId}`,
    purpose: 'comms-contact-name-embed',
  })
  let vector: number[] | undefined
  try {
    [vector] = await deps.modelClient.embedMany([safeLabel], {
      usage: commsContactJobAttribution(context, 'comms-contact-name-embed', Boolean(payload.origin)),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 500) : 'embedding request failed'
    await writeProjection(deps.prisma, payload, { status: 'failed', error: detail, vector: null, model })
    throw error
  }
  if (!vector || vector.length !== EMBEDDING_DIMENSIONS) {
    const detail = `embedding dimensions ${vector?.length ?? 'missing'}; expected ${EMBEDDING_DIMENSIONS}`
    await writeProjection(deps.prisma, payload, { status: 'failed', error: detail, vector: null, model })
    throw new Error(detail)
  }
  if (!await writeProjection(deps.prisma, payload, { status: 'indexed', error: null, vector, model })) return

  await enqueueQueueJob(deps.prisma, {
    topic: COMMS_CONTACT_JUDGE_TOPIC,
    idempotencyKey: commsContactJudgeJobKey({
      identityId: payload.identityId,
      contentHash: payload.contentHash,
      originUserId: payload.origin?.userId,
    }),
    payload: {
      organizationId: payload.organizationId,
      teamId: payload.teamId,
      identityId: payload.identityId,
      ...(payload.origin ? { origin: payload.origin } : {}),
    },
  })
}
