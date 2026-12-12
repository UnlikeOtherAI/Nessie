import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AGENT_MODEL_TIER_ERROR_CODES,
  type AgentModelTier,
  type CommsTranslationSettings,
  type ModelTierOffer,
  type UpdateCommsTranslationSettings,
} from '@nessie/schemas'

import { CommsTranslationError } from './translation.js'

/**
 * A team's translation policy: whether it translates, and the tier of the
 * organisation's models it translates on. The tier is resolved under the
 * team's residency at run time, as an agent's is; no model is ever named here.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

export type StoredCommsTranslationPolicy = {
  enabled: boolean
  modelTier: AgentModelTier | null
  provider: string | null
  model: string | null
  revision: number
  updatedByActorId: string | null
}

export const parseCommsTranslationPolicy = (value: unknown): StoredCommsTranslationPolicy | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  return {
    enabled: Boolean(r.enabled),
    modelTier: typeof r.modelTier === 'string' ? r.modelTier as AgentModelTier : null,
    provider: typeof r.provider === 'string' ? r.provider : null,
    model: typeof r.model === 'string' ? r.model : null,
    revision: typeof r.revision === 'number' ? r.revision : 1,
    updatedByActorId: typeof r.updatedByActorId === 'string' ? r.updatedByActorId : null,
  }
}

type PolicyStore = Pick<PrismaClient, 'team' | '$transaction'>

/** The tiers the team is offered, read only for a reader who may change the policy. */
export type TranslationTierOffers = () => Promise<ModelTierOffer[]>

export const readTranslationSettings = async (
  prisma: Pick<PrismaClient, 'team'>,
  input: { canManage: boolean; offers: TranslationTierOffers; teamId: string },
): Promise<CommsTranslationSettings> => {
  const [team, availableTiers] = await Promise.all([
    prisma.team.findUnique({ where: { id: input.teamId }, select: { commsTranslationPolicy: true } }),
    input.canManage ? input.offers() : [],
  ])
  const policy = parseCommsTranslationPolicy(team?.commsTranslationPolicy)
  return {
    availableTiers,
    canManage: input.canManage,
    enabled: policy?.enabled ?? false,
    modelTier: policy?.modelTier ?? null,
    revision: policy?.revision ?? 1,
    teamId: input.teamId,
  }
}

/**
 * Write the policy, for a team manager. A tier must be one the team is
 * offered (`AGENT_MODEL_TIER_UNAVAILABLE`); keeping the stored tier always
 * passes, so the plan moving under a team never blocks switching it off. A
 * stale revision is refused (`TRANSLATION_SETTINGS_CHANGED`). The retired
 * provider/model columns are cleared on every write.
 */
export const writeTranslationSettings = async (
  prisma: PolicyStore,
  input: {
    actorId: string
    body: UpdateCommsTranslationSettings
    offers: TranslationTierOffers
    teamId: string
  },
): Promise<CommsTranslationSettings> => {
  const { body } = input
  const [teamRow, availableTiers] = await Promise.all([
    prisma.team.findUnique({ where: { id: input.teamId }, select: { commsTranslationPolicy: true } }),
    input.offers(),
  ])
  const current = parseCommsTranslationPolicy(teamRow?.commsTranslationPolicy)
  if (body.modelTier && body.modelTier !== current?.modelTier
    && !availableTiers.some((offer) => offer.tier === body.modelTier)) {
    throw new CommsTranslationError(400, AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE,
      'That level is not offered to this team.')
  }
  const revisionChanged = () => new CommsTranslationError(
    409, 'TRANSLATION_SETTINGS_CHANGED', 'Translation settings changed; reload them.',
  )
  if ((current?.revision ?? 1) !== body.expectedRevision) throw revisionChanged()
  const writePolicy = async (db: Pick<PrismaClient, 'team'> & Partial<Pick<PrismaClient, '$queryRaw'>>) => {
    if (db.$queryRaw) {
      await db.$queryRaw`SELECT id FROM teams WHERE id = ${input.teamId}::uuid FOR UPDATE`
    }
    const locked = await db.team.findUnique({
      where: { id: input.teamId },
      select: { commsTranslationPolicy: true },
    })
    const latest = parseCommsTranslationPolicy(locked?.commsTranslationPolicy)
    if ((latest?.revision ?? 1) !== body.expectedRevision) throw revisionChanged()
    const next: StoredCommsTranslationPolicy = {
      enabled: body.enabled,
      model: null,
      modelTier: body.modelTier,
      provider: null,
      updatedByActorId: input.actorId,
      revision: (latest?.revision ?? 1) + 1,
    }
    await db.team.update({
      where: { id: input.teamId },
      data: { commsTranslationPolicy: next as unknown as Prisma.InputJsonValue },
    })
    return next
  }
  const policy = prisma.$transaction
    ? await prisma.$transaction((tx) => writePolicy(tx))
    : await writePolicy(prisma)
  return {
    availableTiers,
    canManage: true,
    enabled: policy.enabled,
    modelTier: policy.modelTier,
    revision: policy.revision,
    teamId: input.teamId,
  }
}
