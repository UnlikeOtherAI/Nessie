import { LOCAL_CLI_ENGINES, type AgentModelTier } from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import type { AgentModelOption } from '../../../../lib/api-client'
import { tierOfOption } from '../../model-tiers/tier-options'

/**
 * A model as the picker hands it on. `ownPlanForTeam` is there only once the owner of that Codex plan
 * has said yes to a whole team using it; that the catalogue offers the model is never that yes.
 */
export type ChosenModelOption = AgentModelOption & {
  ownPlanForTeam?: true
  /** The computer accepted a new window. Refresh the binding even if the model stayed the same. */
  contextEntered?: true
}

export const canEnterLocalContext = (option: AgentModelOption): boolean =>
  option.source === 'local' && option.localContextSource !== 'reported' && !option.localCliEngine

export const requiresLocalContext = (option: AgentModelOption | undefined): boolean =>
  Boolean(option && canEnterLocalContext(option) && option.contextWindowTokens === undefined
    && option.localInferenceHostId && option.localManifestDigest)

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

/** Claude Code or Codex on a computer: named for where it runs, and whose plan it spends. */
const cliOptionLabel = (option: AgentModelOption): string | null => option.localCliEngine
  ? i18n.t('localInference.cli.option', { ns: 'settingsConnections', engine: option.displayName,
    computer: option.localComputerLabel ?? '' }) : null

export const modelOptionLabel = (option: AgentModelOption): string => {
  const cli = cliOptionLabel(option)
  if (cli) return cli
  const model = option.source === 'personal_plan' ? option.displayName
    : option.source === 'subscription' && option.fundingOwnerName
    ? option.providerDisplayName
    : option.displayName === option.model ? option.model : `${option.displayName} (${option.model})`
  const funding = modelFundingLabel(option)
  return funding ? `${model} — ${funding}` : model
}

/**
 * The option in a sentence. The server writes catalogue descriptions itself,
 * but a model on the person's own computer arrives as a code, said here in
 * their language.
 */
export const modelOptionDescription = (
  option: Pick<AgentModelOption, 'description' | 'localRuntime'>,
): string | undefined => option.localRuntime
  ? i18n.t(option.localRuntime === 'nessie_desktop'
    ? 'localInference.runtime.desktop' : 'localInference.runtime.computer', { ns: 'settingsConnections' })
  : option.description

// The model id repeats under the display name because that is the string the
// run actually sends to Ledger; the catalogue description follows it when the
// provider ships one.
export const modelOptionSubtitle = (option: AgentModelOption): string =>
  option.source === 'personal_plan' ? option.providerDisplayName
  : option.localCliEngine ? i18n.t('localInference.cli.optionSubtitle', { ns: 'settingsConnections',
    vendor: LOCAL_CLI_ENGINES[option.localCliEngine].vendor }) :
  [
    option.source === 'subscription' || option.displayName !== option.model ? option.model : undefined,
    modelOptionDescription(option),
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
 * A new computer choice names a host and build. On reopening, the agent
 * instead names a binding. Neither may fall through to a different computer.
 */
export const findModelOption = (
  options: AgentModelOption[],
  model: string,
  provider: string,
  modelSubscriptionId?: string,
  localInferenceHostId?: string,
  localManifestDigest?: string,
  localInferenceBindingId?: string | null,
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
  if (modelSubscriptionId) return matches.find((option) => option.modelSubscriptionId === modelSubscriptionId)
  if (localInferenceBindingId && matches.some(modelOptionUsesExecutor)) {
    return matches.find(option => option.localInferenceBindingId === localInferenceBindingId)
  }
  return matches[0]
}

/** Everything a search may match an option on, lower-cased. */
export const modelOptionSearchText = (option: AgentModelOption): string =>
  [
    option.displayName,
    option.model,
    option.providerDisplayName,
    modelOptionDescription(option) ?? '',
    option.accountLabel ?? '',
    // "Codex on Mac mini" is found by the computer's name too.
    option.localCliEngine ? option.localComputerLabel ?? '' : '',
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
 * the person types. Use the browser's inserted text when available: replacing
 * a selection with a shorter search can look exactly like deleting a suffix.
 * A deletion still means "clear this and show me everything".
 */
export const readTypedQuery = (
  shown: string, next: string, edit?: Pick<InputEvent, 'data' | 'inputType'>,
): string => {
  if (shown === '') return next
  const inserting = edit?.inputType.startsWith('insert')
  if (inserting && edit?.data) return edit.data
  let prefix = 0
  while (prefix < shown.length && shown[prefix] === next[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < shown.length - prefix
    && suffix < next.length - prefix
    && shown[shown.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix += 1
  // Some browsers omit paste data. Strip the old name only if the entire
  // name is still present around the insertion.
  if (prefix + suffix === shown.length) return next.slice(prefix, next.length - suffix)
  return !inserting && prefix + suffix === next.length ? '' : next
}

/** What a model selection sends to the agent: a tier, a named model, or a local binding. */
export type ModelSelectionUpdate = {
  localInferenceBindingId?: string
  model?: string
  modelSubscriptionId?: string | null
  modelTier?: AgentModelTier
  provider?: string
}

/**
 * An existing local selection is not a new activation. A tier is sent as the
 * tier alone: the server drops whatever named model the agent was on.
 */
export const modelSelectionUpdate = (
  option: AgentModelOption,
  bindingId: string | null,
  currentBindingId: string | null | undefined,
): ModelSelectionUpdate => {
  if (modelOptionUsesExecutor(option)) {
    return bindingId && bindingId !== currentBindingId ? { localInferenceBindingId: bindingId } : {}
  }
  const modelTier = tierOfOption(option)
  if (modelTier) return { modelTier }
  // Explicit null moves a cloud model off a previously linked personal plan.
  return { model: option.model, provider: option.provider, modelSubscriptionId: option.modelSubscriptionId ?? null }
}
