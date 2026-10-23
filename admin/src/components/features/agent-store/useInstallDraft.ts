import type { AgentInstallPlan } from '@nessie/schemas'
import type { AgentModelOption } from '../../../lib/api-client'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { initialInstallState, type InstallFormState } from './install-view'
import { installChoices, installChoicesSchema, resolveInstallChoices } from './install-draft'

export const useInstallDraft = (
  slug: string,
  plan: AgentInstallPlan,
  options: readonly AgentModelOption[],
) => {
  const initial = installChoices(initialInstallState(plan, options))
  const buffer = useDraft(draftKey('agent-store-install', slug), {
    initial,
    revive: (stored) => {
      const parsed = installChoicesSchema.safeParse(stored)
      return parsed.success ? parsed.data : null
    },
  })
  const state = resolveInstallChoices(buffer.draft, plan, options)
  const patch = (next: Partial<InstallFormState>) => buffer.setDraft((current) =>
    installChoices({ ...resolveInstallChoices(current, plan, options), ...next }))
  return { state, patch, clear: buffer.clear, saveError: buffer.saveError }
}
