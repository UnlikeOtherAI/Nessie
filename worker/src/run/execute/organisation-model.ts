import { RunFundingChanged } from './subscription-binding.js'
import { loadConfig } from '@nessie/config'
import {
  DEFAULT_AGENT_MODEL_TIER,
  RunOrganisationModelPinSchema,
  type AgentEffort,
  type AgentModelTier,
  type ModelResidency,
  type RunOrganisationModelPin,
  type StoredAgentThinking,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  isOrganisationModelLane,
  resolveOrganisationModel,
  type DeploymentModelConfig,
  type OrganisationModelResolution,
} from '@nessie/team-admin'
import { Prisma, type PrismaClient } from '@prisma/client'

import { buildDirectRoute } from '../inference.js'
import { createProviderRequestHeadersResolver } from '../inference-identity.js'
import { resolveRunInputTokenLimit } from '../inference-output-capacity.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Which model and effort a run on the organisation's models uses: its agent's
 * tier and Thinking, resolved once through the installation's plan in its
 * team's place (`resolveOrganisationModel`) and pinned on the run.
 *
 * A retry, a resume and every physical continuation of the same work reuse the
 * pin (`inheritRunContextFields`); a new run resolves again, so a change to the
 * plan or the residency reaches an agent on its next run. A residency with no
 * model starts no inference call: the run fails closed rather than running on
 * a host outside it.
 *
 * A person's own model (`isOrganisationModelLane` false), an approved model
 * profile pinned on the run (`Run.outcomeModelProvider`) and a task worker,
 * which inherits its parent's admitted model exactly, are not resolved here.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */

const runtimeModelConfig = loadConfig().model
const deploymentModelConfig: DeploymentModelConfig = runtimeModelConfig

export type OrganisationModelTarget = {
  agent: { teamId?: string | null }
  channel: { organizationId: string; owningTeamId?: string | null }
}

/**
 * The team whose place a run answers to: its agent's team, else — for an
 * organisation-wide agent such as a built-in — the team the run acts in. Null
 * answers to the organisation alone.
 */
export const organisationModelTeamId = (context: OrganisationModelTarget): string | null =>
  context.agent.teamId ?? context.channel.owningTeamId ?? null

/**
 * What an agent's tier of the organisation's models resolves to for a run's
 * team: a level set to No one there is skipped for the nearest offered one,
 * and the agent's Thinking moves the level's effort.
 */
export const resolveRunOrganisationModel = (
  prisma: Pick<PrismaClient, 'installationSetting' | 'scopedSetting'>,
  context: OrganisationModelTarget,
  tier: AgentModelTier,
  config: DeploymentModelConfig = deploymentModelConfig,
  thinking: StoredAgentThinking = null,
): Promise<OrganisationModelResolution> => resolveOrganisationModel(prisma, {
  config,
  levelAccess: 'apply',
  organizationId: context.channel.organizationId,
  teamId: organisationModelTeamId(context),
  thinking,
  tier,
})

/**
 * A resolution as the pin a run keeps. An assigned tier runs at the tier's
 * effort moved by the agent's Thinking, never the agent's own effort; the
 * deployment's model runs at the agent's own and ignores Thinking.
 */
export const organisationModelPinOf = (
  resolution: Exclude<OrganisationModelResolution, { kind: 'unavailable' }>,
  tierRequested: AgentModelTier,
  agentEffort: AgentEffort,
): RunOrganisationModelPin => ({
  version: 1,
  tierRequested,
  tierUsed: resolution.kind === 'assigned' ? resolution.tier : null,
  residency: resolution.residency,
  deploymentDefault: resolution.kind === 'deployment_default',
  provider: resolution.provider,
  model: resolution.model,
  effort: resolution.kind === 'assigned' ? resolution.effort : agentEffort,
})

export type RunOrganisationModelAdmission =
  | { kind: 'admitted' }
  | { kind: 'unavailable'; residency: ModelResidency; teamId: string | null }

const applyPin = (context: RunContext, pin: RunOrganisationModelPin): void => {
  Object.assign(context.agent, { effort: pin.effort, model: pin.model, provider: pin.provider })
  context.run.organisationModelPin = pin
  context.organisationModel = {
    deploymentDefault: pin.deploymentDefault,
    residency: pin.residency,
    tierRequested: pin.tierRequested,
    tierUsed: pin.tierUsed,
  }
}

/**
 * Pin the first resolution on the run row. Two executors admitting the same
 * run race on one conditional write; the loser adopts the winner's pin, so a
 * run never answers on two models.
 */
const pinOnRun = async (
  prisma: Pick<PrismaClient, 'run'>,
  runId: string,
  pin: RunOrganisationModelPin,
): Promise<RunOrganisationModelPin> => {
  const written = await prisma.run.updateMany({
    data: { organisationModelPin: pin },
    where: { id: runId, organisationModelPin: { equals: Prisma.DbNull }, modelSubscriptionId: null,
      localInferenceBindingId: null, personalInferenceSnapshot: { equals: Prisma.DbNull } },
  })
  if (written.count === 1) return pin
  const row = await prisma.run.findUniqueOrThrow({ select: { organisationModelPin: true }, where: { id: runId } })
  if (!row.organisationModelPin) throw new RunFundingChanged('Run funding changed during admission.', 1_000)
  return RunOrganisationModelPinSchema.parse(row.organisationModelPin)
}

/**
 * A run already pinned to the organisation's models stays on them: an agent
 * switched to a person's own model while the run waited must not move the
 * rest of its work to another provider, computer or purse. Called before any
 * lane is resolved, so the personal-lane resolvers see the organisation lane.
 */
export const keepPinnedOrganisationLane = (context: RunContext): void => {
  if (!context.run.organisationModelPin) return
  Object.assign(context.agent, {
    localInferenceBindingId: null, model: null, modelSubscriptionId: null, provider: null,
  })
}

/**
 * Put this run's organisation model on its agent, in place, after its funding
 * lane is known and before any inference is set up.
 */
export const admitRunOrganisationModel = async (
  prisma: Pick<PrismaClient, 'installationSetting' | 'run' | 'scopedSetting'>,
  context: RunContext,
  config: DeploymentModelConfig = deploymentModelConfig,
): Promise<RunOrganisationModelAdmission> => {
  if (context.workerAssignment) {
    const inherited = context.workerModelSnapshot?.organisationModel
    if (inherited) context.organisationModel = inherited
    return { kind: 'admitted' }
  }
  if (context.run.outcomeModelProvider || !isOrganisationModelLane(context.agent)) return { kind: 'admitted' }
  if (context.run.organisationModelPin) {
    applyPin(context, RunOrganisationModelPinSchema.parse(context.run.organisationModelPin))
    return { kind: 'admitted' }
  }
  const tier = context.agent.modelTier ?? DEFAULT_AGENT_MODEL_TIER
  const resolution = await resolveRunOrganisationModel(prisma, context, tier, config, context.agent.thinking ?? null)
  if (resolution.kind === 'unavailable') {
    return { kind: 'unavailable', residency: resolution.residency, teamId: organisationModelTeamId(context) }
  }
  const pin = organisationModelPinOf(resolution, tier, context.agent.effort)
  applyPin(context, await pinOnRun(prisma, context.run.id, pin))
  return { kind: 'admitted' }
}

/**
 * The context window of a run the organisation pays for, from the input limit
 * Ledger publishes for its admitted model. Held for this execution only, never
 * on the run row, which a delegated or continued run on another model copies.
 * With none published the run keeps the worker's own table
 * (`context-window.ts`).
 */
export const admitOrganisationModelWindow = async (
  deps: Pick<ExecutionDependencies, 'ledgerIdentity' | 'prisma'>,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  context: RunContext,
  modelConfig = runtimeModelConfig,
): Promise<void> => {
  const route = buildDirectRoute(context.agent, modelConfig).stages[0]!
  const limit = await resolveRunInputTokenLimit(deps.prisma, {
    modelConfig,
    organizationId: context.channel.organizationId,
    providerKey: route.provider,
    requestedModel: route.model,
    // Built per read, so a refusal to attribute it is one more unread limit.
    requestHeadersForProvider: async (config) => createProviderRequestHeadersResolver({
      attribution: attributionFromActorContext(payload.actorContext, {
        agentId: context.agent.id, agentKind: context.agent.agentKind, runId: context.run.id,
      }),
      ledgerIdentity: deps.ledgerIdentity,
    })(config),
  })
  if (limit) context.run.modelContextWindowTokens = limit
}
