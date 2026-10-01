import type { AgentModelOption } from '../../../../lib/api-client'
import type { ModelTier } from '../../../../facades/inference-models/model-tiers'
import { findTier, tierName, type Translate } from '../../model-tiers/tier-copy'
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
 * Which part of the list a row belongs to. `tier` and `current` exist only in
 * simple mode: the organisation's choices, and the agent's own model when it
 * is not one of them — kept in the list so reopening it never reads as having
 * thrown the choice away.
 */
export type PickerLane = 'current' | 'ledger' | 'local' | 'subscription' | 'tier'

export type PickerRow = {
  lane: PickerLane
  option: AgentModelOption
  tier: ModelTier | null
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
): PickerRow[] => {
  const ordered = orderModelOptionsForPicker(options.filter((option) => !option.selectionDisabled))
  const assigned = options.filter((option) => option.selectionDisabled)
    .map((option): PickerRow => ({ lane: 'current', option, tier: null }))
  if (!tiers) {
    return [...ordered.map((option) => ({ lane: modelOptionSource(option), option, tier: null })), ...assigned]
  }
  const ledger = ordered.filter((option) => modelOptionSource(option) === 'ledger')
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
  const personal = ordered
    .filter((option) => modelOptionSource(option) !== 'ledger')
    .map((option) => ({ lane: modelOptionSource(option), option, tier: null }))
  return [...personal, ...choices, ...current, ...assigned]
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
): AgentModelOption[] =>
  (tiers ? pickerRows(options, tiers, null).map((row) => row.option) : [...options])
    .filter((option) => !option.selectionDisabled)

/** What the field shows for a row: a choice's name, else the model's. */
export const pickerRowTitle = (row: Pick<PickerRow, 'option' | 'tier'>, t: Translate): string =>
  row.tier ? tierName(row.tier, t) : [
    row.option.source === 'subscription' && row.option.fundingOwnerName
      ? row.option.providerDisplayName : row.option.displayName,
    modelFundingLabel(row.option),
  ].filter(Boolean).join(' — ')

/** The field's text for the selection, which is a choice's name in simple mode. */
export const pickerValueLabel = (
  value: AgentModelOption,
  tiers: readonly ModelTier[] | null,
  t: Translate,
): string => {
  const tier = tiers ? findTier(tiers, value) : null
  return tier ? tierName(tier, t) : modelOptionLabel(value)
}

/**
 * The small line under a row. For a choice it is the model it runs on, so
 * anybody who wants to know can see it — the one thing simple mode must never
 * hide.
 */
export const pickerRowDetail = (row: Pick<PickerRow, 'option' | 'tier'>): string =>
  row.tier
    ? `${row.option.displayName} · ${row.option.providerDisplayName}`
    : modelOptionSubtitle(row.option)

/**
 * `filterModelOptions` over rows, where a choice also matches on its own
 * name — somebody who sees "Standard" types "standard", not the model id.
 */
export const filterPickerRows = (rows: PickerRow[], query: string, t: Translate): PickerRow[] => {
  const terms = searchTerms(query)
  if (terms.length === 0) return rows
  return rows.filter((row) => {
    const haystack = row.tier
      ? `${tierName(row.tier, t).toLowerCase()} ${modelOptionSearchText(row.option)}`
      : modelOptionSearchText(row.option)
    return terms.every((term) => haystack.includes(term))
  })
}
