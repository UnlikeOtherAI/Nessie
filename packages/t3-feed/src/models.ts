import {
  applyProviderOptionSelection, buildModelOptions, buildTraitsTriggerDisplay, compatibleRuntimeModeForChoices,
  favoriteCatalogModels, formatProviderUpdateRequiredNotice, getPromptControlledTraits, getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue, groupByProvider, groupModelsBySubProvider, isCatalogModelVisible, modelFavoriteKey,
  phrases, resolveProviderOptionDescriptors, runtimeModeChoicesForSupportedModes, searchCatalogModels,
  selectableProviderOptionChoices, withStoredThreadModelOptions, type ModelOption, type ProviderGroup, type Selection,
} from '../upstream/t3.js'
import type { Mark, Providers } from './providers'
import type { Words } from './words'

export const FAVORITES = 'favorites'

export type ModelRequest = {
  readonly selection: Selection | null
  /** The model the session itself runs, whose options carry over to a newly picked one. */
  readonly stored?: Selection | null
  readonly project?: string | null
  readonly prompt?: string
  readonly runtimeMode?: string
  /** The rail tab that is open; T3 decides when none is. */
  readonly rail?: string
  readonly query?: string
  /** Older models and backends a person opened or closed. */
  readonly toggled?: readonly string[]
  /** Stars pressed here that the computer has not confirmed yet. */
  readonly stars?: Readonly<Record<string, boolean>>
}
/** What the composer's model button says. */
export type ModelButton = Mark & { readonly name: string; readonly summary: string }
export type ModelRow = { readonly id: string } & (
  | { readonly kind: 'header'; readonly label: string; readonly mark?: Mark }
  | { readonly kind: 'model'; readonly key: string; readonly label: string; readonly selected: boolean
    readonly favorite: boolean; readonly enabled: boolean; readonly star: string; readonly detail?: string
    readonly badges?: readonly string[]; readonly notice?: string; readonly mark?: Mark }
  | { readonly kind: 'backend'; readonly key: string; readonly label: string; readonly detail?: string
    readonly open?: boolean; readonly count?: number }
  | { readonly kind: 'older'; readonly key: string; readonly label: string }
  | { readonly kind: 'notice' | 'empty'; readonly label: string }
)
export type OptionRow = { readonly id: string; readonly label: string } & (
  | { readonly kind: 'switch'; readonly on: boolean }
  | { readonly kind: 'choice'; readonly value: string; readonly choices: ReadonlyArray<{
    readonly id: string; readonly label: string; readonly detail?: string; readonly selected: boolean
  }> }
)
export type ModelPicker = {
  readonly button: ModelButton
  readonly rail: string
  readonly tabs: ReadonlyArray<{ readonly key: string; readonly label: string; readonly mark?: Mark }>
  readonly rows: readonly ModelRow[]
  readonly options: { readonly title: string; readonly model?: string; readonly rows: readonly OptionRow[] }
  readonly find: string
  /** False when this Nessie Computer cannot say or save favourites. */
  readonly stars: boolean
}
export type FavoriteChange = { readonly provider: string; readonly model: string; readonly favorite: boolean }

export class Models {
  private readonly options: readonly ModelOption[]
  private readonly groups: readonly ProviderGroup[]
  private readonly favorites: ReadonlySet<string>
  private readonly applied: ModelOption | undefined

  constructor(
    private readonly providers: Providers, private readonly words: Words, private readonly request: ModelRequest,
  ) {
    const { catalog } = providers
    this.options = buildModelOptions(catalog, request.selection, undefined, request.project ?? null)
    this.groups = groupByProvider(this.options)
    this.applied = this.options.find((option) => this.isApplied(option))
    const favorites = new Set((catalog.settings.favorites ?? []).map(({ model, provider }) => (
      modelFavoriteKey(provider, this.slugOf(provider, model)))))
    for (const [key, on] of Object.entries(request.stars ?? {})) {
      if (on) favorites.add(key)
      else favorites.delete(key)
    }
    this.favorites = favorites
  }

  /** A Nessie Computer older than the catalogue neither saves stars nor takes options with a message. */
  private get isHeld(): boolean { return this.providers.catalog.settings.favorites !== null }

  private isApplied({ selection }: ModelOption): boolean {
    const now = this.request.selection
    return selection.instanceId === now?.instanceId && selection.model === now.model
  }

  /** A favourite can be saved under another name of its model; an exact name wins. */
  private slugOf(provider: string, model: string): string {
    const models = this.providers.catalog.providers.find(({ instanceId }) => instanceId === provider)?.models ?? []
    return (models.find(({ slug }) => slug === model)
      ?? models.find((row) => (row as { aliases?: readonly string[] }).aliases?.includes(model)))?.slug ?? model
  }

  private descriptors() {
    return resolveProviderOptionDescriptors({
      capabilities: this.applied?.capabilities, selections: this.request.selection?.options,
    })
  }

  button(): ModelButton {
    const { selection, prompt = '' } = this.request
    const { say } = this.words
    if (!selection) return { driver: '', label: '', name: say(phrases.chooseModel()), summary: '' }
    const descriptors = this.descriptors()
    const traits = getPromptControlledTraits(descriptors, prompt)
    const { label: summary } = buildTraitsTriggerDisplay({
      descriptors, primarySelectDescriptorId: traits.primarySelectDescriptor?.id ?? null,
      ultrathinkPromptControlled: traits.ultrathinkPromptControlled, modelSelection: selection,
    }, say)
    return { ...this.providers.end(selection), summary }
  }

  private modelRow(option: ModelOption, showProvider: boolean): ModelRow {
    const { say } = this.words
    const favorite = this.favorites.has(option.key)
    const mark = this.providers.mark(option)
    const detail = [showProvider && mark.initials ? mark.label : '', option.subtitle].filter(Boolean).join(' · ')
    const badges = [option.isDefault && phrases.defaultModel(), option.isLegacy && phrases.legacyModel(),
      option.isUnavailable && phrases.unavailableModel()].filter((badge) => badge !== false && badge !== undefined)
    return {
      kind: 'model', id: `model:${option.key}`, key: option.key, label: option.label, favorite,
      selected: this.isApplied(option), enabled: option.isUnavailable !== true,
      star: say((favorite ? phrases.removeFavorite : phrases.addFavorite)(option.providerLabel, option.label)),
      ...(detail ? { detail } : {}), ...(badges.length ? { badges: badges.map(say) } : {}),
      ...(option.notice ? { notice: option.notice } : {}), ...(showProvider ? { mark } : {}),
    }
  }

  private isOpen(key: string, byDefault: boolean): boolean {
    return (this.request.toggled ?? []).includes(key) !== byDefault
  }

  private providerRows(group: ProviderGroup): ModelRow[] {
    const { say } = this.words
    const key = `legacy:${group.providerKey}`
    const open = this.isOpen(key, false)
    const models = group.models.filter(isCatalogModelVisible)
    const isOlder = (model: ModelOption) => model.isLegacy && !this.favorites.has(model.key)
    const older = models.filter(isOlder)
    const shown = [...models.filter((model) => !isOlder(model)),
      ...older.filter((model) => open || this.isApplied(model))]
    const rows: ModelRow[] = []
    if (group.subProviders?.length) {
      const { groups, ungrouped } = groupModelsBySubProvider(shown, group.subProviders, ({ subtitle }) => subtitle)
      rows.push(...ungrouped.map((model) => this.modelRow(model, false)))
      for (const { models: backed, subProvider: { name, unavailableReason } } of groups) {
        const backend = `${group.providerKey}:sub-provider:${name}`
        const isOpen = !unavailableReason && this.isOpen(backend, backed.some((model) => this.isApplied(model)))
        rows.push({
          kind: 'backend', id: backend, key: backend, label: name,
          ...(unavailableReason ? { detail: unavailableReason } : { open: isOpen, count: backed.length }),
        })
        if (isOpen) rows.push(...backed.map((model) => this.modelRow({ ...model, subtitle: '' }, false)))
      }
    } else rows.push(...shown.map((model) => this.modelRow(model, false)))
    if (older.some((model) => !this.isApplied(model))) {
      rows.push({ kind: 'older', id: key, key, label: say(open ? phrases.olderLess() : phrases.olderMore()) })
    }
    return rows
  }

  private rows(rail: string, query: string): ModelRow[] {
    const { locale, say } = this.words
    const rows: ModelRow[] = []
    if (query) {
      rows.push(...searchCatalogModels(this.groups, query, this.favorites).map((model) => this.modelRow(model, true)))
    } else if (rail === FAVORITES) {
      rows.push({ kind: 'header', id: 'header', label: say(phrases.favorites()) },
        ...favoriteCatalogModels(this.groups, this.favorites).map((model) => this.modelRow(model, true)))
    }
    for (const group of this.groups) {
      if (!query && group.providerKey !== rail) continue
      if (!query) {
        const [first] = group.models
        rows.push({
          kind: 'header', id: 'header', label: group.providerLabel,
          ...(first ? { mark: { driver: first.providerDriver, label: group.providerLabel } } : {}),
        }, ...this.providerRows(group))
      }
      const notice = group.updateRequired
        ? formatProviderUpdateRequiredNotice(group.updateRequired, query, say, locale) : null
      if (notice) rows.push({ kind: 'notice', id: `notice:${group.providerKey}`, label: notice })
    }
    if (rows.some(({ kind }) => kind !== 'header')) return rows
    const empty = query ? phrases.noMatches() : rail === FAVORITES ? phrases.noFavorites() : phrases.noModels()
    return [...rows, { kind: 'empty', id: 'empty', label: say(empty) }]
  }

  private optionRows(): OptionRow[] {
    const { say } = this.words
    const { prompt = '', runtimeMode = '', selection } = this.request
    const descriptors = this.descriptors()
    const traits = getPromptControlledTraits(descriptors, prompt)
    const rows = descriptors.map((descriptor): OptionRow => {
      const { id, label, type } = descriptor
      if (type === 'boolean') return { kind: 'switch', id, label, on: descriptor.currentValue === true }
      const said = traits.ultrathinkPromptControlled && id === traits.primarySelectDescriptor?.id
      const value = said ? 'ultrathink' : getProviderOptionCurrentValue(descriptor, selection)
      return {
        kind: 'choice', id, label,
        value: said ? 'Ultrathink' : getProviderOptionCurrentLabel(descriptor, selection) ?? '',
        choices: selectableProviderOptionChoices(descriptor).map((choice) => ({
          id: choice.id, label: choice.label, selected: choice.id === value,
          ...(choice.description ? { detail: choice.description } : {}),
        })),
      }
    })
    if (!runtimeMode || !this.isHeld) return rows
    const modes = runtimeModeChoicesForSupportedModes(this.applied?.supportedRuntimeModes)
    const mode = compatibleRuntimeModeForChoices(runtimeMode, modes)
    const current = modes.find((choice) => choice.mode === mode)
    return [...rows, {
      kind: 'choice', id: 'runtimeMode', label: say(phrases.runtime()), value: current ? say(current.label) : '',
      choices: modes.map((choice) => ({
        id: choice.mode, label: say(choice.label), detail: say(choice.description), selected: choice.mode === mode,
      })),
    }]
  }

  picker(): ModelPicker {
    const { say } = this.words
    const { query = '', selection } = this.request
    const starred = this.isHeld ? [{ key: FAVORITES, label: say(phrases.favorites()) }] : []
    const known = this.groups.map(({ providerKey }) => providerKey)
    const rail = [...starred.map(({ key }) => key), ...known].find((key) => key === this.request.rail)
      ?? (favoriteCatalogModels(this.groups, this.favorites).length ? FAVORITES
        : known.find((key) => key === selection?.instanceId) ?? known[0] ?? FAVORITES)
    const rows = this.rows(rail, query.trim())
    const listed = rows.some((row) => row.kind === 'model' && row.selected)
    return {
      button: this.button(), rail, rows, find: say(phrases.findModel()),
      stars: this.isHeld,
      tabs: [...starred, ...this.groups.map(({ models, ...group }) => ({
        key: group.providerKey, label: group.providerLabel,
        ...(models[0] ? { mark: this.providers.mark(models[0]) } : {}),
      }))],
      options: {
        title: say(phrases.options()), rows: this.optionRows(),
        ...(listed || !selection ? {} : { model: this.button().name }),
      },
    }
  }

  /** The selection after pressing a model; the session's own model gets back the options it has there. */
  pick(key: string): Selection | null {
    const option = this.options.find((candidate) => candidate.key === key && !candidate.isUnavailable)
    if (!option) return null
    const stored = this.request.stored ?? this.request.selection
    return stored ? withStoredThreadModelOptions(option, stored) : option.selection
  }

  /** The permission mode a picked model runs in: the session's own, or the nearest one the model has. */
  modeFor(key: string): string {
    const { runtimeMode = '' } = this.request
    const option = this.options.find((candidate) => candidate.key === key)
    return runtimeMode && option
      ? compatibleRuntimeModeForChoices(runtimeMode, runtimeModeChoicesForSupportedModes(option.supportedRuntimeModes))
      : runtimeMode
  }

  setOption(id: string, value: string | boolean): Selection | null {
    const { selection } = this.request
    const options = applyProviderOptionSelection(this.descriptors(), { id, value })
    return selection && options ? { ...selection, options } : null
  }

  /** An unstar names every name the favourite is saved under, because T3 removes exact names. */
  star(key: string): readonly FavoriteChange[] {
    if (!this.isHeld) return []
    const option = this.options.find((candidate) => candidate.key === key)
    if (!option) return []
    const provider = option.selection.instanceId
    const favorite = !this.favorites.has(key)
    const saved = favorite ? [] : (this.providers.catalog.settings.favorites ?? [])
      .filter((row) => row.provider === provider && this.slugOf(provider, row.model) === option.slug)
      .map(({ model }) => model)
    return [...new Set([option.slug, ...saved])].map((model) => ({ provider, model, favorite }))
  }
}
