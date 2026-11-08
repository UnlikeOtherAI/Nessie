import { LOCAL_CLI_ENGINES } from '@nessie/schemas'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { Translate } from '../../model-tiers/tier-copy'

export const modelOptionKey = (
  option: Pick<AgentModelOption, 'localInferenceHostId' | 'modelSubscriptionId' | 'model' | 'provider'>,
): string => `${option.provider} ${option.model} ${option.localInferenceHostId ?? option.modelSubscriptionId ?? ''}`

/**
 * Which purse an option spends. Absent means the deployment's Ledger credits —
 * the shape every option had before personal subscriptions existed.
 */
export const modelOptionSource = (
  option: Pick<AgentModelOption, 'source'>,
): NonNullable<AgentModelOption['source']> => option.source ?? 'ledger'

/** Both sources require a computer binding; transport does not decide where computation happens. */
export const modelOptionUsesExecutor = (option: Pick<AgentModelOption, 'source'>): boolean =>
  option.source === 'local' || option.source === 'personal_plan'

export const modelFundingLabel = (option: AgentModelOption): string =>
  option.fundingTeamName && option.fundingOwnerName
    ? `${option.fundingTeamName} (${option.fundingOwnerName})` : option.fundingOwnerName ?? ''

/** Claude Code or Codex on one of the person's computers: "Claude Code on Mac mini". */
export const cliEngineOptionTitle = (option: AgentModelOption, t: Translate): string | null =>
  option.localCliEngine && option.localComputerLabel
    ? t('cliEngine.onComputer', { engine: option.displayName, computer: option.localComputerLabel }) : null

export const modelOptionLabel = (option: AgentModelOption, t: Translate): string => {
  const model = cliEngineOptionTitle(option, t) ?? (option.source === 'personal_plan' ? option.displayName
    : option.source === 'subscription' && option.fundingOwnerName
    ? option.providerDisplayName
    : option.displayName === option.model ? option.model : `${option.displayName} (${option.model})`)
  const funding = modelFundingLabel(option)
  return funding ? `${model} — ${funding}` : model
}

// The model id repeats under the display name because that is the string the
// run actually sends to Ledger; the catalogue description follows it when the
// provider ships one.
export const modelOptionSubtitle = (option: AgentModelOption, t: Translate): string =>
  option.source === 'personal_plan' ? option.providerDisplayName
  // Its prompts leave the computer for the provider's cloud, under the owner's own plan.
  : option.localCliEngine ? option.selectionDisabled
    ? t('cliEngine.signedOut', { program: LOCAL_CLI_ENGINES[option.localCliEngine].program })
    : t('cliEngine.detail', { company: LOCAL_CLI_ENGINES[option.localCliEngine].company }) :
  [
    option.source === 'subscription' || option.displayName !== option.model ? option.model : undefined,
    option.description,
    // Only when a person has linked two accounts at one provider does the
    // server send this; otherwise it would be noise beside every row.
    option.accountLabel,
  ]
    .filter(Boolean)
    .join(' — ')
  || option.providerDisplayName

/**
 * The form resolves its selected model by matching model AND provider against
 * the catalogue, so a pair that resolves to nothing — a model the Design
 * Assistant invented, or one Ledger has since withdrawn — is not a selection
 * at all. Callers apply the returned option, never the raw pair.
 *
 * `modelSubscriptionId` narrows a person who has linked TWO accounts at one
 * provider: both accounts contribute a row per model, identical in
 * (provider, model), and the pointer is the only thing that tells them apart.
 * Omitted or blank — the Design Assistant names a model, never an account —
 * the first matching row stands, as it always did.
 */
export const findModelOption = (
  options: AgentModelOption[],
  model: string,
  provider: string,
  modelSubscriptionId?: string,
  localInferenceHostId?: string,
  localManifestDigest?: string,
): AgentModelOption | undefined => {
  const matches = options.filter(
    (option) => option.model === model && option.provider === provider,
  )
  if (localInferenceHostId) {
    return matches.find((option) =>
      option.localInferenceHostId === localInferenceHostId
      && (!localManifestDigest || option.localManifestDigest === localManifestDigest),
    )
  }
  if (!modelSubscriptionId) return matches[0]
  return matches.find((option) => option.modelSubscriptionId === modelSubscriptionId)

}

/** Everything a search may match an option on, lower-cased. */
export const modelOptionSearchText = (option: AgentModelOption): string =>
  [
    option.displayName,
    option.model,
    option.providerDisplayName,
    option.description ?? '',
    option.accountLabel ?? '',
    option.localComputerLabel ?? '',
    modelFundingLabel(option),
  ]
    .join(' ')
    .toLowerCase()

/** A query's whitespace-separated terms, lower-cased; empty means "no filter". */
export const searchTerms = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean)

/**
 * Every whitespace-separated term must match somewhere, so "openai mini" and
 * "mini openai" both land on the same model.
 */
export const filterModelOptions = (
  options: AgentModelOption[],
  query: string,
): AgentModelOption[] => {
  const terms = searchTerms(query)
  if (terms.length === 0) return options
  return options.filter((option) => {
    const haystack = modelOptionSearchText(option)
    return terms.every((term) => haystack.includes(term))
  })
}

/**
 * Picker order: a person's own linked subscriptions first, the Ledger
 * catalogue after them, each side keeping the order the server sent.
 *
 * The catalogue arrives Ledger-first and stays that way everywhere the order
 * carries meaning — the preselection a new agent gets, and the shortlist the
 * Design Assistant is shown — because a default must never move spend onto
 * somebody's personal plan. This is presentation only: a Ledger catalogue runs
 * to hundreds of models, and a person who linked their own plan had to scroll
 * past every one of them to reach the handful they pay for.
 */
export const orderModelOptionsForPicker = (
  options: AgentModelOption[],
): AgentModelOption[] => [
  // Linked subscriptions lead in their own group; local machines follow.
  // Local models spend neither the deployment nor a personal subscription.
  ...options.filter((option) => modelOptionSource(option) === 'subscription'),
  ...options.filter((option) => modelOptionSource(option) === 'personal_plan'),
  ...options.filter((option) => modelOptionSource(option) === 'local'),
  ...options.filter((option) => modelOptionSource(option) === 'ledger'),
]

/**
 * What a person actually typed into a field that was still showing the model
 * they had selected.
 *
 * The picker keeps the selected model's name in the field while the list is
 * open — blanking it back to the placeholder reads as having thrown the choice
 * away — so the first keystroke arrives as the whole name plus one character.
 * No caret trick can avoid that: the list opens over the field and swallows the
 * rest of the press, so a selection made on the way down is gone by the time
 * the person types. One insertion is simply the difference between the two
 * strings; deleting instead means "clear this and show me everything".
 */
export const readTypedQuery = (shown: string, next: string): string => {
  if (shown === '') return next
  if (next.length <= shown.length) return ''
  let prefix = 0
  while (prefix < shown.length && shown[prefix] === next[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < shown.length - prefix
    && shown[shown.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix += 1
  return next.slice(prefix, next.length - suffix)
}

/** An existing local selection is not a new activation. */
export const modelSelectionUpdate = (
  option: AgentModelOption,
  bindingId: string | null,
  currentBindingId: string | null | undefined,
): { localInferenceBindingId?: string; model?: string; provider?: string; modelSubscriptionId?: string | null } => {
  if (modelOptionUsesExecutor(option)) {
    return bindingId && bindingId !== currentBindingId ? { localInferenceBindingId: bindingId } : {}
  }
  // Explicit null moves a cloud model off a previously linked personal plan.
  return { model: option.model, provider: option.provider, modelSubscriptionId: option.modelSubscriptionId ?? null }
}
