import type { AgentModelOption } from '../../../../lib/api-client'
import type { ModelTier } from '../../../../facades/inference-models/model-tiers'
import type { OfferedModelProfile } from '../../../../facades/inference-profiles/hooks'
import { findTier, tierName, type Translate } from '../../model-tiers/tier-copy'
import {
  cliEngineOptionTitle,
  modelOptionLabel,
  modelFundingLabel,
  modelOptionSearchText,
  modelOptionSource,
  modelOptionSubtitle,
  orderModelOptionsForPicker,
  searchTerms,
} from './model-options'

/**
 * Which part of the list a row belongs to. `tier` and `current` exist only in
 * simple mode: the organisation's choices, and the agent's own model when it
 * is not one of them — kept in the list so reopening it never reads as having
 * thrown the choice away. `profile` is the organisation's purpose profiles,
 * each a named Ledger model, in a section of their own.
 */
export type PickerLane = 'current' | 'ledger' | 'local' | 'profile' | 'subscription' | 'tier'

export type PickerRow = {
  lane: PickerLane
  option: AgentModelOption
  profile?: OfferedModelProfile
  tier: ModelTier | null
}

/**
 * The offered profiles whose model this picker may offer, by name. A profile
 * is a Ledger pair, so one whose model is switched off here, or that this
 * person may not use, is simply not listed — `options` is already the
 * caller's available set, as it is for the choices.
 */
const profileRows = (
  ledger: readonly AgentModelOption[],
  profiles: readonly OfferedModelProfile[] | null,
): PickerRow[] => (profiles ?? []).flatMap((profile) => {
  const option = ledger.find((candidate) =>
    candidate.provider === profile.provider && candidate.model === profile.model)
  return option ? [{ lane: 'profile' as const, option, profile, tier: null }] : []
})

/** The one offered profile a selection runs on, when exactly one names its model. */
export const findProfile = (
  profiles: readonly OfferedModelProfile[] | null,
  value: Pick<AgentModelOption, 'model' | 'provider' | 'source'>,
): OfferedModelProfile | null => {
  if (modelOptionSource(value) !== 'ledger') return null
  const matches = (profiles ?? []).filter((profile) =>
    profile.provider === value.provider && profile.model === value.model)
  return matches.length === 1 ? matches[0]! : null
}

/**
 * The rows the picker lists, in order.
 *
 * Without choices this is {@link orderModelOptionsForPicker}. With them, the
 * choices replace the Ledger catalogue after personal plans — there are at most
 * five, so nobody scrolls past them to reach their own plan. A person's own
 * computers and plans lead: an organisation has no standing over
 * those (docs/standards/personal-model-subscriptions.md). A choice whose model
 * is not among `options` — switched off, or withdrawn upstream — is not
 * offered, because `options` is already the caller's available set.
 */
export const pickerRows = (
  options: readonly AgentModelOption[],
  tiers: readonly ModelTier[] | null,
  value: AgentModelOption | null,
  profiles: readonly OfferedModelProfile[] | null = null,
): PickerRow[] => {
  const ordered = orderModelOptionsForPicker(options.filter((option) => !option.selectionDisabled))
  // A signed-out Claude Code or Codex stays among the person's own computers,
  // greyed, so they see why it cannot be chosen; any other disabled row is a current assignment.
  const signedOut = options.filter((option) => option.selectionDisabled && option.localCliEngine)
    .map((option): PickerRow => ({ lane: 'local', option, tier: null }))
  const assigned = options.filter((option) => option.selectionDisabled && !option.localCliEngine)
    .map((option): PickerRow => ({ lane: 'current', option, tier: null }))
  const ledger = ordered.filter((option) => modelOptionSource(option) === 'ledger')
  const personal = ordered
    .filter((option) => modelOptionSource(option) !== 'ledger')
    .map((option): PickerRow => ({
      lane: option.source === 'local' ? 'local' : 'subscription',
      option, tier: null,
    }))
    .concat(signedOut)
  // Purpose profiles follow a person's own models and lead the organisation's.
  const named = profileRows(ledger, profiles)
  if (!tiers) {
    return [
      ...personal,
      ...named,
      ...ledger.map((option) => ({ lane: 'ledger' as const, option, tier: null })),
      ...assigned,
    ]
  }
  const choices = [...tiers]
    .sort((left, right) => left.level - right.level)
    .flatMap((tier) => {
      const option = ledger.find((candidate) =>
        candidate.provider === tier.provider && candidate.model === tier.model)
      return option ? [{ lane: 'tier' as const, option, tier }] : []
    })
  const current = value && modelOptionSource(value) === 'ledger' && !findTier(tiers, value)
    ? [{ lane: 'current' as const, option: value, tier: null }]
    : []
  return [...personal, ...named, ...choices, ...current, ...assigned]
}

/**
 * What a person — and the Design Assistant, which is shown the same list — may
 * choose from: the choices and a person's own models when choices are on, in
 * the order the picker lists them, and every option otherwise. The choices
 * are Ledger models; a new agent explicitly defaults to that lane rather than
 * the first presentation row, so a default never spends a personal plan.
 */
export const choosableModelOptions = (
  options: readonly AgentModelOption[],
  tiers: readonly ModelTier[] | null,
  profiles: readonly OfferedModelProfile[] | null = null,
): AgentModelOption[] =>
  (tiers ? [...new Set(pickerRows(options, tiers, null, profiles).map((row) => row.option))] : [...options])
    .filter((option) => !option.selectionDisabled)

/** What the field shows for a row: a choice's or a profile's name, else the model's. */
export const pickerRowTitle = (row: Pick<PickerRow, 'option' | 'profile' | 'tier'>, t: Translate): string =>
  row.tier ? tierName(row.tier, t) : row.profile ? row.profile.label : [
    cliEngineOptionTitle(row.option, t) ?? (row.option.source === 'subscription' && row.option.fundingOwnerName
      ? row.option.providerDisplayName : row.option.displayName),
    modelFundingLabel(row.option),
  ].filter(Boolean).join(' — ')

/**
 * The field's text for the selection: a choice's name in simple mode, else
 * the one profile that runs on it. An agent stores its model, not a profile,
 * so a model two profiles share reads as the model itself.
 */
export const pickerValueLabel = (
  value: AgentModelOption,
  tiers: readonly ModelTier[] | null,
  t: Translate,
  profiles: readonly OfferedModelProfile[] | null = null,
): string => {
  const tier = tiers ? findTier(tiers, value) : null
  if (tier) return tierName(tier, t)
  return findProfile(profiles, value)?.label ?? modelOptionLabel(value, t)
}

/**
 * The small line under a row. For a choice it is the model it runs on, so
 * anybody who wants to know can see it — the one thing simple mode must never
 * hide.
 */
export const pickerRowDetail = (row: Pick<PickerRow, 'option' | 'profile' | 'tier'>, t: Translate): string =>
  row.tier || row.profile
    ? [`${row.option.displayName} · ${row.option.providerDisplayName}`, row.profile?.guidance].filter(Boolean).join(' — ')
    : modelOptionSubtitle(row.option, t)

/**
 * `filterModelOptions` over rows, where a choice also matches on its own
 * name — somebody who sees "Standard" types "standard", not the model id.
 */
export const filterPickerRows = (rows: PickerRow[], query: string, t: Translate): PickerRow[] => {
  const terms = searchTerms(query)
  if (terms.length === 0) return rows
  return rows.filter((row) => {
    const named = row.tier ? tierName(row.tier, t) : row.profile ? `${row.profile.label} ${row.profile.guidance}` : ''
    const haystack = `${named.toLowerCase()} ${modelOptionSearchText(row.option)}`
    return terms.every((term) => haystack.includes(term))
  })
}
