import { thinkingOptionsFor, type AgentModelOption } from '@nessie/schemas'
import {
  listSubscriptionAdapters,
  SUBSCRIPTION_PROVIDER_PREFIX,
} from '@nessie/model-subscriptions'

import type { AdmittedModelTierOffers } from './model-tier-resolution.js'

/**
 * The model half of the Agent Designer's generated design catalogue.
 *
 * Two sources, each with its own rule. The organisation's models are chosen by
 * level (`modelTier`), from the levels the requester's team is offered
 * (`listAdmittedModelTiers`), each with the model it runs on today, who may
 * choose it and the Thinking it offers. A person's
 * own linked plans (`listSubscriptionModelOptions`) are named by their exact
 * pair, go only on an agent they own, and are never a default nobody chose.
 */

const bullet = (line: string): string => `- ${line}`

export type GlobalAgentModelCatalogueFacts = {
  /** The levels offered to the requester's team. Null when they could not be read; never a guess. */
  tiers: Pick<AdmittedModelTierOffers, 'tiers'> | null
  /** This person's own linked plans' models (`source: 'subscription'`); null when unreadable. */
  models: AgentModelOption[] | null
}

/** The model parameters, stated with both sources they may come from. */
export const modelPairParameterLine = (): string =>
  "modelTier — a level of the organisation's models, from the levels listed below; the default "
  + "when omitted. thinking — quick, deep, or null for the level's standard; only an option the "
  + "level lists, and only with a level. provider + model — only one of this person's own linked plans, whose provider "
  + `is written ${SUBSCRIPTION_PROVIDER_PREFIX}<key>, sent together and never with modelTier.`

/**
 * A person's own linked plan, written with its two fields named: a plan's
 * provider is `subscription/<key>`, so a `provider/model` shorthand would read
 * as three segments with no way to split them.
 */
const describeOwnPlan = (option: AgentModelOption): string =>
  bullet(
    `provider ${option.provider}, model ${option.model} — ${option.displayName}`
    + (option.contextWindowTokens ? `; context ${option.contextWindowTokens} tokens` : '; context unknown')
    + (option.modelAvailability === 'unverified' ? '; access unverified' : '')
    + (option.accountLabel
      ? ` (account ${option.accountLabel}; modelSubscriptionId ${option.modelSubscriptionId})`
      : ''),
  )

/**
 * Rendered in full, never cut by the deployment shortlist: a person's own
 * handful was the one thing they came to ask for, and it sat past the end of
 * a hundred-entry catalogue.
 */
const ownPlansSection = (plans: AgentModelOption[]): string[] => {
  if (plans.length === 0) {
    const providers = listSubscriptionAdapters()
      .map((adapter) => adapter.displayName)
      .join(', ')
    return [
      'No selectable personal models appear in this catalogue. Check account_connections_list or Connected accounts '
      + 'before concluding no plan is linked: discovery can fail for a linked account. A person links one — '
      + `${providers} — under Your settings › Connected accounts › AI plans (/settings/accounts?tab=ai), `
      + 'and it then appears here for the agents they own. The key or sign-in goes '
      + 'only into that settings form, never into this chat.',
    ]
  }
  return [
    `This person's own linked plans (${new Set(plans.map((plan) => plan.modelSubscriptionId ?? plan.provider)).size})`
    + ' — a personal model connection, '
    + 'not a connector. The pair goes only on an agent this person owns, which then '
    + 'runs on their plan instead of the organisation\'s credits: put an agent on one '
    + 'when they ask for it, never as a default nobody chose. Written exactly as listed:',
    ...plans.map(describeOwnPlan),
    ...(plans.some((plan) => plan.accountLabel)
      ? [bullet(
          'Two accounts at one provider are told apart by modelSubscriptionId — '
          + 'pass the one they mean beside the pair.',
        )]
      : []),
  ]
}

const describeTier = (offer: AdmittedModelTierOffers['tiers'][number]): string => bullet(
  `${offer.tier} — runs on ${offer.displayName} (${offer.providerDisplayName}), effort ${offer.effort}`
  + `; thinking: ${thinkingOptionsFor(offer).join(', ')}`
  + (offer.deepEffort ? ` (deep runs at ${offer.deepEffort})` : '')
  + (offer.access === 'admins' ? '; only organisation or team owners and admins may choose it' : ''),
)

const tierSection = (tiers: GlobalAgentModelCatalogueFacts['tiers']): string[] => {
  if (tiers === null) {
    return ['The levels could not be read just now. Leave modelTier unset so the agent runs at the default level, '
      + 'and say so.']
  }
  if (tiers.tiers.length === 0) {
    return ['No level is offered to this team: no model is set up for where its models run. '
      + 'An organisation owner or admin chooses that under Admin › AI models.']
  }
  return [
    "Levels of the organisation's models offered to this team, least to most capable:",
    ...tiers.tiers.map(describeTier),
  ]
}

export const modelCatalogueSection = (facts: GlobalAgentModelCatalogueFacts): string[] => [
  ...tierSection(facts.tiers),
  '',
  ...(facts.models === null
    ? ["This person's own linked plans could not be read just now."]
    : ownPlansSection(facts.models.filter((option) => option.source === 'subscription'))),
]
