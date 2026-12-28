import { buildModelOptions, type ModelOption } from '../upstream/t3.js'

export type CatalogModel = { readonly slug: string; readonly name: string; readonly shortName?: string }
export type CatalogProvider = {
  readonly instanceId: string; readonly driver: string; readonly displayName?: string; readonly accentColor?: string
  readonly enabled: boolean; readonly installed: boolean; readonly auth: { readonly status: string }
  readonly models: readonly CatalogModel[]
}
type Favorite = { readonly provider: string; readonly model: string }
/** The part of T3's server configuration that says which models a person may choose. */
export type Catalog = {
  readonly providers: readonly CatalogProvider[]
  readonly settings: {
    readonly favorites: readonly Favorite[] | null
    readonly providerModelPreferences: Readonly<Record<string, unknown>> | null
    readonly providerInstances: Readonly<Record<string, unknown>>
    readonly projectSettingsOverrides: Readonly<Record<string, unknown>>
  }
}
/** What a Nessie Computer older than the catalogue sends: provider ids and bare model slugs. */
export type OlderProvider = { readonly provider: string; readonly label?: string; readonly models: readonly string[] }

/** An icon with the initials T3 puts beside it when two accounts share one logo. */
export type Mark = {
  readonly driver: string; readonly label: string; readonly initials?: string; readonly color?: string
}

const DRIVERS = ['claudeAgent', 'githubCopilot', 'antigravity', 'acpRegistry', 'opencode', 'cursor', 'codex', 'grok',
  'kiro', 'muse', 'fx', 'pi']
const driverOf = (instance: string): string =>
  DRIVERS.find((driver) => instance === driver || new RegExp(`^${driver}[-_:]`).test(instance)) ?? instance

/** `claude-opus-5-6` as "Claude Opus 5.6". */
const nameOf = (slug: string): string => slug.replace(/^gpt-/, 'GPT-').replace(/(\d)-(?=\d)/g, '$1.')
  .replace(/(?<!GPT)-/g, ' ').replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase())

const olderCatalog = (providers: readonly OlderProvider[]): Catalog => ({
  providers: providers.map(({ provider, label, models }) => ({
    instanceId: provider, driver: driverOf(provider), ...(label ? { displayName: label } : {}),
    enabled: true, installed: true, auth: { status: 'authenticated' },
    models: models.map((slug) => ({ slug, name: nameOf(slug) })),
  })),
  settings: { favorites: null, providerModelPreferences: null, providerInstances: {}, projectSettingsOverrides: {} },
})

export class Providers {
  readonly catalog: Catalog
  constructor(catalog: Catalog | null | undefined, older: readonly OlderProvider[]) {
    this.catalog = catalog ?? olderCatalog(older)
  }

  /** The catalogue row for an instance's model, or one that says no more than its ids. */
  option(instanceId: string, model: string | undefined): ModelOption | undefined {
    return buildModelOptions(this.catalog, { instanceId, model: model ?? '' }, undefined, null, true)
      .find((option) => option.selection.instanceId === instanceId && option.selection.model === (model ?? ''))
  }

  mark(option: ModelOption): Mark {
    const badge = option.providerBadge
    return {
      driver: option.providerDriver, label: option.providerLabel,
      ...(badge?.showBadge ? { initials: badge.initials } : {}),
      ...(badge?.accentColor ? { color: badge.accentColor } : {}),
    }
  }

  /** One end of a handoff: which account, and the model's short name. */
  end({ instanceId, model }: { instanceId: string; model?: string }): Mark & { readonly name: string } {
    const option = this.option(instanceId, model)
    if (!option) return { driver: driverOf(instanceId), label: instanceId, name: model ?? instanceId }
    return { ...this.mark(option), name: model ? option.shortName ?? option.label : option.providerLabel }
  }
}
