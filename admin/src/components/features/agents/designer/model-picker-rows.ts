import type { AgentModelTier } from '../../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../../lib/api-client'
import { isRestrictedTierOption, tierOfOption } from '../../model-tiers/tier-options'
import {
  modelOptionLabel,
  modelFundingLabel,
  modelOptionSearchText,
  modelOptionSource,
  modelOptionSubtitle,
  orderModelOptionsForPicker,
  searchTerms,
} from './model-options'

/**
 * Which part of the list a row belongs to. `tier` is one of the
 * organisation's six tiers; `local` and `subscription` are a person's own
 * models; `ledger` is a model named directly, which only the instance
 * operator's lists hold; `current` is an assignment shown but not selectable.
 */
export type PickerLane = 'current' | 'ledger' | 'local' | 'subscription' | 'tier'

export type PickerRow = {
  lane: PickerLane
  option: AgentModelOption
  tier: AgentModelTier | null
}

/**
 * The rows the picker lists, in order.
 *
 * A person's own computers and plans lead: an organisation has no standing
 * over those (docs/standards/personal-model-subscriptions.md). The
 * organisation's tiers follow, least capable first — there are at most six,
 * so nobody scrolls past them to reach their own plan. A level only admins
 * can choose stays in its place among them, disabled, with the reason as its
 * small line.
 */
export const pickerRows = (options: readonly AgentModelOption[]): PickerRow[] => {
  const listed = (option: AgentModelOption) => !option.selectionDisabled || isRestrictedTierOption(option)
  const ordered = orderModelOptionsForPicker(options.filter(listed))
  const assigned = options.filter((option) => !listed(option))
    .map((option): PickerRow => ({ lane: 'current', option, tier: tierOfOption(option) }))
  const personal = ordered
    .filter((option) => modelOptionSource(option) !== 'ledger')
    .map((option): PickerRow => ({
      lane: option.source === 'local' ? 'local' : 'subscription',
      option, tier: null,
    }))
  const organisation = ordered
    .filter((option) => modelOptionSource(option) === 'ledger')
    .map((option): PickerRow => {
      const tier = tierOfOption(option)
      return { lane: tier ? 'tier' : 'ledger', option, tier }
    })
  return [...personal, ...organisation, ...assigned]
}

/**
 * What a person — and the Design Assistant, which is shown the same list — may
 * choose from, in the order the picker lists it. A new agent explicitly
 * defaults to the organisation's lane rather than the first row, so a default
 * never spends a personal plan.
 */
export const choosableModelOptions = (options: readonly AgentModelOption[]): AgentModelOption[] =>
  pickerRows(options).map((row) => row.option).filter((option) => !option.selectionDisabled)

/** What the list shows for a row: a tier's name, else the model's. */
export const pickerRowTitle = (row: Pick<PickerRow, 'option' | 'tier'>): string =>
  row.tier ? row.option.displayName
    // Several computers offer the same program: a row says which one, as the field does once it is chosen.
    : row.option.localCliEngine ? modelOptionLabel(row.option) : [
      row.option.source === 'subscription' && row.option.fundingOwnerName
        ? row.option.providerDisplayName : row.option.displayName,
      modelFundingLabel(row.option),
    ].filter(Boolean).join(' — ')

/** The field's text for the selection: a tier's name, else the model's own label. */
export const pickerValueLabel = (value: AgentModelOption): string =>
  tierOfOption(value) ? value.displayName : modelOptionLabel(value)

/**
 * The small line under a row. For a tier it is the model it runs on, so
 * anybody who wants to know can see it — the one thing a tier must never hide.
 */
export const pickerRowDetail = (row: Pick<PickerRow, 'option' | 'tier'>): string =>
  row.tier ? row.option.providerDisplayName : modelOptionSubtitle(row.option)

/**
 * `filterModelOptions` over rows. A tier matches on its name, its purpose and
 * the model it runs on — all part of the option's own search text.
 */
export const filterPickerRows = (rows: PickerRow[], query: string): PickerRow[] => {
  const terms = searchTerms(query)
  if (terms.length === 0) return rows
  return rows.filter((row) => {
    const haystack = modelOptionSearchText(row.option)
    return terms.every((term) => haystack.includes(term))
  })
}
