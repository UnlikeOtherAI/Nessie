import type { AgentInstallBody, AgentInstallPlan, AgentListingCounts } from '@nessie/schemas'
import type { AgentModelOption } from '../../../lib/api-client'
import { listingLearnedTotal } from './agent-store-view'

/**
 * The add dialog's choices, as plain state: what the plan offers, what the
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

/** The option the plan's resolved model names, among the ones this person may choose. */
export const planModelOption = (
  plan: AgentInstallPlan,
  options: readonly AgentModelOption[],
): AgentModelOption | null =>
  plan.model
    ? options.find((option) =>
      option.provider === plan.model?.provider
      && option.model === plan.model.model
      // A recommendation never spends a personal plan the installer did not pick.
      && (option.source ?? 'ledger') === 'ledger') ?? null
    : null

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

export const installBody = (state: InstallFormState, plan: AgentInstallPlan): AgentInstallBody | null => {
  if (!state.model || state.name.trim().length === 0) return null
  const groups = installGroups(plan.counts)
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
    model: state.model.model,
    modelSubscriptionId: state.model.modelSubscriptionId ?? null,
    name: state.name.trim(),
    provider: state.model.provider,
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
