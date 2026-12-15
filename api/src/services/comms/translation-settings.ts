import type { PrismaClient } from '@prisma/client'
import {
  AGENT_MODEL_TIER_ERROR_CODES,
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

type PolicyStore = Pick<PrismaClient, 'commsTranslationPolicy'>

/** The tiers the team is offered, read only for a reader who may change the policy. */
export type TranslationTierOffers = () => Promise<ModelTierOffer[]>

export const readTranslationSettings = async (
  prisma: PolicyStore,
  input: { canManage: boolean; offers: TranslationTierOffers; teamId: string },
): Promise<CommsTranslationSettings> => {
  const [policy, availableTiers] = await Promise.all([
    prisma.commsTranslationPolicy.findUnique({ where: { teamId: input.teamId } }),
    input.canManage ? input.offers() : [],
  ])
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
  const [current, availableTiers] = await Promise.all([
    prisma.commsTranslationPolicy.findUnique({ where: { teamId: input.teamId } }),
    input.offers(),
  ])
  if (body.modelTier && body.modelTier !== current?.modelTier
    && !availableTiers.some((offer) => offer.tier === body.modelTier)) {
    throw new CommsTranslationError(400, AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE,
      'That level is not offered to this team.')
  }
  const revisionChanged = () => new CommsTranslationError(
    409, 'TRANSLATION_SETTINGS_CHANGED', 'Translation settings changed; reload them.',
  )
  if ((current?.revision ?? 1) !== body.expectedRevision) throw revisionChanged()
  const fields = {
    enabled: body.enabled, model: null, modelTier: body.modelTier, provider: null, updatedByActorId: input.actorId,
  }
  const [policy] = current
    ? await prisma.commsTranslationPolicy.updateManyAndReturn({
      data: { ...fields, revision: { increment: 1 } },
      where: { teamId: input.teamId, revision: body.expectedRevision },
    })
    : await prisma.commsTranslationPolicy.createManyAndReturn({
      data: [{ ...fields, revision: 2, teamId: input.teamId }],
      skipDuplicates: true,
    })
  if (!policy) throw revisionChanged()
  return {
    availableTiers,
    canManage: true,
    enabled: policy.enabled,
    modelTier: policy.modelTier,
    revision: policy.revision,
    teamId: input.teamId,
  }
}
