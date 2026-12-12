import type { z } from 'zod'
import { DEFAULT_AGENT_MODEL_TIER, type AgentModelFundingSchema, type AgentModelTier } from '@nessie/schemas'
import type { AgentModelOption } from '../../../../lib/api-client'
import { agentModelIdentity, tierOfOption, TIER_OPTION_PROVIDER } from '../../model-tiers/tier-options'
import { modelOptionSource } from './model-options'

type Funding = z.infer<typeof AgentModelFundingSchema>
type FundedAgent = {
  model?: string | null
  modelTier?: AgentModelTier | null
  provider?: string | null
  systemManaged?: boolean
}
type ModelChoice = Pick<AgentModelOption, 'model' | 'provider'>
  & Partial<Pick<AgentModelOption, 'localInferenceHostId' | 'localManifestDigest' | 'modelSubscriptionId'>>

/** The tier a built-in runs on when a person has made no private choice. */
export const sharedTierOf = (
  agent: Pick<FundedAgent, 'modelTier'> | undefined,
  funding: Funding | undefined,
): AgentModelTier => funding?.sharedTier ?? agent?.modelTier ?? DEFAULT_AGENT_MODEL_TIER

/** Whether choosing this option returns a built-in to its shared tier, clearing the private choice. */
export const isSharedDefaultChoice = (
  option: AgentModelOption,
  agent: Pick<FundedAgent, 'modelTier'> | undefined,
  funding: Funding | undefined,
): boolean => tierOfOption(option) === sharedTierOf(agent, funding)

/**
 * What the model-only picker shows as chosen: a person's private model, else
 * their private tier, else — for a built-in — its shared tier; for any other
 * agent, the agent's own model.
 */
export const fundingModelIdentity = (agent: FundedAgent, funding: Funding | undefined): ModelChoice => {
  if (funding?.current) return funding.current
  if (funding?.currentTier) return { model: funding.currentTier, provider: TIER_OPTION_PROVIDER }
  return agent.systemManaged
    ? { model: sharedTierOf(agent, funding), provider: TIER_OPTION_PROVIDER }
    : agentModelIdentity(agent)
}

/**
 * What the model-only picker offers.
 *
 * A built-in is one shared row, so a person's choice is private: any of their
 * own plans, any model on their own computers, or any tier their team is
 * offered, with the shared tier as the way back.
 *
 * Any other agent shown model-only is one this person may fund but not
 * configure: their own plans, beside its current model as a fixed row.
 *
 * `options` is the person's own models and the team's tiers (`tierOptions`).
 */
export const modelFundingOptions = (
  options: readonly AgentModelOption[],
  agent: FundedAgent | undefined,
  funding: Funding | undefined,
): AgentModelOption[] => {
  const personal = options.filter((option) => option.source === 'subscription' || option.source === 'personal_plan')
  if (agent?.systemManaged) {
    // The shared tier cannot be chosen while a private choice may not be withdrawn.
    const resetDisabled = Boolean(funding?.current || funding?.currentTier) && !funding?.canRevoke
    const tiers = options.filter((option) => tierOfOption(option) !== null)
      .map((option) => isSharedDefaultChoice(option, agent, funding)
        ? { ...option, selectionDisabled: resetDisabled } : option)
    const local = options.filter((option) => modelOptionSource(option) === 'local')
    return [...personal, ...local, ...tiers]
  }
  const current = agent ? agentModelIdentity(agent) : null
  return [...personal, ...options.filter((option) =>
    option.source !== 'subscription' && option.source !== 'personal_plan'
    && option.model === current?.model && option.provider === current?.provider)
    .map((option) => ({ ...option, selectionDisabled: true }))]
}
