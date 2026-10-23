import { AgentInstallBodySchema, type AgentInstallPlan } from '@nessie/schemas'
import { z } from 'zod'
import type { AgentModelOption } from '../../../lib/api-client'
import { modelOptionKey } from '../agents/designer/model-options'
import type { InstallFormState } from './install-view'

// Persist choices, never the install plan, connected-account records or model
// availability. Every restoration resolves those against the current reads.
export const installChoicesSchema = AgentInstallBodySchema.pick({
  apps: true, include: true, tools: true, visibility: true,
}).extend({ name: z.string(), modelKey: z.string().nullable() })
type InstallChoices = z.infer<typeof installChoicesSchema>

export const installChoices = (state: InstallFormState): InstallChoices => ({
  apps: [...state.apps], include: state.include, name: state.name,
  modelKey: state.model ? modelOptionKey(state.model) : null,
  tools: [...state.tools], visibility: state.visibility,
})

export const resolveInstallChoices = (
  choices: InstallChoices,
  plan: AgentInstallPlan,
  options: readonly AgentModelOption[],
): InstallFormState => ({
  apps: new Set(plan.apps.filter((app) => app.state === 'connected'
    && choices.apps.includes(app.catalogueKey)).map((app) => app.catalogueKey)),
  include: choices.include,
  model: options.find((option) => modelOptionKey(option) === choices.modelKey) ?? null,
  name: choices.name,
  tools: new Set(plan.tools.filter((tool) => choices.tools.includes(tool.id)).map((tool) => tool.id)),
  visibility: choices.visibility,
})

