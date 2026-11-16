import type { TFunction } from 'i18next'
import {
  resolveModelTierAssignment,
  type AgentInstallBody,
  type AgentInstallPlan,
  type AgentListingCounts,
} from '@nessie/schemas'
import type { AgentInstallRequest } from '../../../facades/agent-store/hooks'
import type { AgentModelOption } from '../../../lib/api-client'
import { tierOfOption } from '../model-tiers/tier-options'
import { listingLearnedTotal } from './agent-store-view'

/**
 * The hire dialog's choices, as plain state: what the plan offers, what the
 * installer changed, and the body that posts. Every choice is the installer's —
 * the listing only supplies what each starts as.
 */
export type InstallFormState = {
  apps: ReadonlySet<string>
  include: AgentInstallBody['include']
  model: AgentModelOption | null
  name: string
  tools: ReadonlySet<string>
  visibility: AgentInstallBody['visibility']
}

/**
 * The tier the dialog starts on: the one the listing recommends, or, where
 * this team is not offered it, the nearest tier it is. A recommendation is
 * always a tier, so it never spends a personal plan the installer did not
 * pick; a listing that recommends none leaves the choice to the installer.
 */
export const planModelOption = (
  plan: AgentInstallPlan,
  options: readonly AgentModelOption[],
): AgentModelOption | null => {
  const offered = options.flatMap((option) => {
    const tier = tierOfOption(option)
    return tier && !option.selectionDisabled ? [{ option, tier }] : []
  })
  const wanted = plan.modelTier ?? plan.modelHint?.tier ?? null
  return wanted ? resolveModelTierAssignment(offered, wanted)?.option ?? null : null
}

export const initialInstallState = (
  plan: AgentInstallPlan,
  options: readonly AgentModelOption[],
): InstallFormState => ({
  // An app is on when this team has it connected; anything else cannot be switched on here.
  apps: new Set(plan.apps.filter((app) => app.state === 'connected').map((app) => app.catalogueKey)),
  include: { checklists: true, documents: true, learned: true, schedules: true },
  model: planModelOption(plan, options),
  name: plan.name,
  tools: new Set(plan.tools.map((tool) => tool.id)),
  visibility: 'team',
})

/** Which "Starts with" rows the listing has anything for; a kind with nothing is not offered. */
export const installGroups = (counts: AgentListingCounts): {
  checklists: number
  documents: number
  learned: number
  schedules: number
} => ({
  checklists: counts.checklists,
  documents: counts.documents,
  learned: listingLearnedTotal(counts),
  schedules: counts.schedules,
})

export const canSubmitInstall = (state: InstallFormState): boolean =>
  state.name.trim().length > 0 && state.model !== null

export const installBody = (state: InstallFormState, plan: AgentInstallPlan): AgentInstallRequest | null => {
  if (!state.model || state.name.trim().length === 0) return null
  const groups = installGroups(plan.counts)
  const modelTier = tierOfOption(state.model)
  return {
    // Only connected apps can be on, whatever the set holds.
    apps: plan.apps
      .filter((app) => app.state === 'connected' && state.apps.has(app.catalogueKey))
      .map((app) => app.catalogueKey),
    include: {
      checklists: groups.checklists > 0 && state.include.checklists,
      documents: groups.documents > 0 && state.include.documents,
      learned: groups.learned > 0 && state.include.learned,
      schedules: groups.schedules > 0 && state.include.schedules,
    },
    ...(modelTier ? { modelTier } : {
      model: state.model.model,
      modelSubscriptionId: state.model.modelSubscriptionId ?? null,
      provider: state.model.provider,
    }),
    name: state.name.trim(),
    tools: plan.tools.filter((tool) => state.tools.has(tool.id)).map((tool) => tool.id),
    visibility: state.visibility,
  }
}

export const toggled = (set: ReadonlySet<string>, value: string, on: boolean): ReadonlySet<string> => {
  const next = new Set(set)
  if (on) next.add(value)
  else next.delete(value)
  return next
}

/**
 * What the toast says once an agent is hired: who it now works for, as the
 * person chose in the dialog — never a team for an agent hired just for them.
 */
export const installedMessage = (
  t: TFunction<'agentStore'>,
  hired: { name: string; team: string | null; visibility: InstallFormState['visibility'] },
): string => {
  if (hired.visibility === 'private') return t('install.addedPrivate', { name: hired.name })
  return hired.team
    ? t('install.added', { name: hired.name, team: hired.team })
    : t('install.addedNoTeam', { name: hired.name })
}
