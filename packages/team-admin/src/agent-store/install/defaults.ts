import type { PrismaClient } from '@prisma/client'
import {
  resolveModelTierAssignment,
  type AgentInstallBody,
  type AgentInstallPlan,
  type AgentModelTier,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { listAdmittedModelTiers } from '../../agent-model-tier-admission.js'
import { captureScheduledLaunchOrigin } from '../../trigger-launch-origin.js'
import type { AgentStoreCatalogueDeps } from '../authority.js'
import { agentStoreViewerOf } from '../visibility.js'

/**
 * A hire's choices with the hire dialog's defaults filled in
 * (`admin/src/components/features/agent-store/install-view.ts`): the listing's
 * name, every offered tool, every connected app, everything the listing comes
 * with, and the recommended level or the nearest one this team is offered.
 * Every value is still the hirer's; the install checks each one again.
 */

export type AgentInstallChoices = {
  apps?: readonly string[]
  include?: Partial<AgentInstallBody['include']>
  model?: string
  modelSubscriptionId?: string | null
  modelTier?: AgentModelTier
  name?: string
  provider?: string
  tools?: readonly string[]
  visibility: AgentInstallBody['visibility']
}

export type AgentInstallChoicesResolved =
  | {
    body: AgentInstallBody
    kind: 'ready'
    /** The listing's schedules were left behind: this hire has no signed-in session to run them as. */
    schedulesLeftBehind: boolean
  }
  /** No model was chosen and the listing recommends none this team is offered. */
  | { kind: 'needs_model'; offeredTiers: AgentModelTier[] }

const learnedTotal = (counts: AgentInstallPlan['counts']): number =>
  counts.procedures + counts.examples + counts.lessons

const defaultTier = async (
  prisma: PrismaClient,
  deps: Pick<AgentStoreCatalogueDeps, 'modelCatalogue'>,
  actor: AuthorizedActionContext,
  plan: AgentInstallPlan,
): Promise<{ offered: AgentModelTier[]; tier: AgentModelTier | null }> => {
  const viewer = agentStoreViewerOf(actor)
  const offers = await listAdmittedModelTiers(prisma, {
    ...await deps.modelCatalogue(actor), organizationId: viewer.organizationId, teamId: viewer.teamId,
  })
  const wanted = plan.modelTier ?? plan.modelHint?.tier ?? null
  return {
    offered: offers.tiers.map((offer) => offer.tier),
    tier: wanted ? resolveModelTierAssignment(offers.tiers, wanted)?.tier ?? null : null,
  }
}

export const resolveAgentInstallChoices = async (
  prisma: PrismaClient,
  deps: Pick<AgentStoreCatalogueDeps, 'ledgerSigningConfigured' | 'modelCatalogue'>,
  actor: AuthorizedActionContext,
  plan: AgentInstallPlan,
  choices: AgentInstallChoices,
): Promise<AgentInstallChoicesResolved> => {
  const named = choices.provider !== undefined || choices.model !== undefined
  let model: Pick<AgentInstallBody, 'model' | 'modelSubscriptionId' | 'modelTier' | 'provider'>
  if (choices.modelTier !== undefined || named) {
    model = {
      ...(choices.modelTier !== undefined ? { modelTier: choices.modelTier } : {}),
      ...(choices.provider !== undefined ? { provider: choices.provider } : {}),
      ...(choices.model !== undefined ? { model: choices.model } : {}),
      modelSubscriptionId: choices.modelSubscriptionId ?? null,
    }
  } else {
    const { offered, tier } = await defaultTier(prisma, deps, actor, plan)
    if (!tier) return { kind: 'needs_model', offeredTiers: offered }
    model = { modelSubscriptionId: null, modelTier: tier }
  }
  const offeredSchedules = plan.counts.schedules > 0 && (choices.include?.schedules ?? true)
  // The install refuses schedules without a session to run them as; a hire
  // from conversation brings the agent without them instead, and says so.
  const canSchedule = captureScheduledLaunchOrigin({
    actorContext: actor, ledgerSigningConfigured: deps.ledgerSigningConfigured,
  }).kind === 'captured'
  const include = {
    checklists: plan.counts.checklists > 0 && (choices.include?.checklists ?? true),
    documents: plan.counts.documents > 0 && (choices.include?.documents ?? true),
    learned: learnedTotal(plan.counts) > 0 && (choices.include?.learned ?? true),
    schedules: offeredSchedules && canSchedule,
  }
  return {
    body: {
      apps: [...(choices.apps
        ?? plan.apps.filter((app) => app.state === 'connected').map((app) => app.catalogueKey))],
      include,
      ...model,
      name: choices.name?.trim() || plan.name,
      tools: [...(choices.tools ?? plan.tools.map((tool) => tool.id))],
      visibility: choices.visibility,
    },
    kind: 'ready',
    schedulesLeftBehind: offeredSchedules && !canSchedule,
  }
}
