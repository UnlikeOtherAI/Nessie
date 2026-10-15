import type { AgentSkillPolicyInput, AgentSkillPolicyRecord } from '@nessie/schemas'

type LoadMode = AgentSkillPolicyInput['selections'][number]['loadMode']
type Mode = AgentSkillPolicyRecord['mode']
type DefaultLoadMode = 'available' | 'always' | null | undefined

/** The two switches a skill row shows: may the agent use it, and does every task start by reading it. */
export type SkillChoice = { use: boolean; always: boolean }

/**
 * One save of the agent's skill policy: a choice per skill id, `null` putting
 * the skill back to what it inherits, and `slug:<slug>` keys dropping a saved
 * choice for a skill that no longer exists. Flat keys, so the patch queue's
 * merge of presses made while a save is in flight keeps every one of them.
 */
export type SkillPolicyPatch = Record<string, LoadMode | null>

const SLUG = 'slug:'
export const unavailableSkillKey = (slug: string) => `${SLUG}${slug}`

/** What a skill is with no choice of the agent's own: a Nessie default as shipped, otherwise the mode. */
const inheritedChoice = (mode: Mode, defaultLoadMode: DefaultLoadMode): SkillChoice => defaultLoadMode
  ? { use: true, always: defaultLoadMode === 'always' }
  : { use: mode === 'all_published', always: false }

export const skillChoice = (mode: Mode, defaultLoadMode: DefaultLoadMode, loadMode?: LoadMode | null): SkillChoice =>
  loadMode ? { use: loadMode !== 'excluded', always: loadMode === 'always' } : inheritedChoice(mode, defaultLoadMode)

/**
 * The saved choice two switches make, or `null` when they say exactly what the
 * skill inherits — so turning a Nessie default back on restores the default
 * rather than pinning a copy of it.
 */
export const skillSelection = (mode: Mode, defaultLoadMode: DefaultLoadMode, choice: SkillChoice): LoadMode | null => {
  const inherited = inheritedChoice(mode, defaultLoadMode)
  if (choice.use === inherited.use && (!choice.use || choice.always === inherited.always)) return null
  return !choice.use ? 'excluded' : choice.always ? 'always' : 'available'
}

/** The full policy write a patch makes from the saved policy; the mode is never changed here. */
export const applySkillPatch = (policy: AgentSkillPolicyRecord, patch: SkillPolicyPatch): AgentSkillPolicyInput => {
  const entries = Object.entries(patch)
  const dropped = new Set(entries.flatMap(([key]) => key.startsWith(SLUG) ? [key.slice(SLUG.length)] : []))
  const chosen = entries.filter(([key]) => !key.startsWith(SLUG))
  const changed = new Set(chosen.map(([skillId]) => skillId))
  return {
    mode: policy.mode,
    revision: policy.revision,
    selections: [
      ...policy.selections.filter(row => !changed.has(row.skillId)),
      ...chosen.flatMap(([skillId, loadMode]) => loadMode ? [{ skillId, loadMode }] : []),
    ],
    unavailableSelections: policy.unavailableSelections.filter(row => !dropped.has(row.slug)),
  }
}

/** The saved policy as it reads with the presses still being saved applied over it. */
export const withPendingChoices = (policy: AgentSkillPolicyRecord, pending: SkillPolicyPatch): AgentSkillPolicyRecord =>
  Object.keys(pending).length ? { ...policy, ...applySkillPatch(policy, pending) } : policy
