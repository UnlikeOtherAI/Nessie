import type { McpAppCategory, McpCatalogEntry, Prisma } from '@prisma/client'
import { AppCategorySchema } from '@nessie/schemas'
import { type OwnedCatalogEntry, type OwnedCatalogRemote } from '@nessie/schemas/owned-catalog-wire'

import { catalogSha256, canonicalCatalogJson } from './material.js'

/** Exact source-controlled bindings only; never match a publisher by its endpoint. */
const LEGACY_CURATION_KEYS = new Set([
  'notion', 'linear', 'sentry', 'atlassian', 'asana', 'deepwiki', 'context7',
  'cloudflare-docs', 'github', 'stripe', 'zapier', 'huggingface', 'paypal', 'square', 'semgrep',
])

export const legacyCatalogKey = (entry: OwnedCatalogEntry): string | null => {
  const ref = entry.sourceRefs.find((candidate) => candidate.sourceId === 'nessie-curation')
  return ref && LEGACY_CURATION_KEYS.has(ref.nativeId) ? ref.nativeId : null
}

export const selectCatalogRemote = (entry: Pick<OwnedCatalogEntry, 'remotes'>): OwnedCatalogRemote | null =>
  entry.remotes.find((remote) => remote.transport === 'http' && usableRemote(remote))
  ?? entry.remotes.find(usableRemote) ?? null

/** A templated remote is usable through its fields; a bare `{...}` the catalogue declares nothing for is not. */
const usableRemote = (remote: OwnedCatalogRemote): boolean =>
  (remote.connectionFields !== undefined || !/[{}]/.test(remote.url))
  && (remote.auth.method !== 'api_key' || Boolean(remote.auth.headerName))

/**
 * An OAuth remote's sign-in. Named addresses make a static flow with the
 * person's own client or the operator's; a service account signs in at the
 * token address alone; scopes and the resource choice travel when the entry
 * states them, and a remote stating nothing keeps exactly `{ method }`.
 */
const oauthConfig = (remote: OwnedCatalogRemote) => {
  const { authorizationUrl, tokenUrl, grant, resourceIndicator, scopes } = remote.auth
  const named = Boolean(tokenUrl && (authorizationUrl || grant === 'client_credentials'))
  const statesScopes = scopes.length > 0 && (named || remote.connectionFields !== undefined)
  return {
    method: 'oauth2' as const,
    ...(named ? { ...(authorizationUrl ? { authorizationUrl } : {}), tokenUrl,
      clientSource: 'operator_or_instance' as const } : {}),
    ...(grant === 'client_credentials' ? { grant } : {}),
    ...(resourceIndicator === false ? { resourceIndicator } : {}),
    ...(named || statesScopes ? { scopes } : {}),
  }
}

/**
 * A catalogue entry's row fields for one of its remotes. Nessie's own
 * connector manifest entries (`nessie-apps/`) are mapped here too, so a Nessie
 * row and a public catalogue row reach the database with one transport and
 * sign-in mapping.
 */
export const mapOwnedCatalogFields = (entry: Pick<OwnedCatalogEntry, 'metadata'>, remote: OwnedCatalogRemote) => {
  const categories: McpAppCategory[] = entry.metadata.categories.flatMap((value) => {
    const category = AppCategorySchema.safeParse(value)
    return category.success ? [category.data] : []
  })
  const authMethod = remote.auth.method === 'unknown' ? 'none' : remote.auth.method
  return {
    label: entry.metadata.displayName,
    description: entry.metadata.description,
    displayName: entry.metadata.displayName,
    shortDescription: entry.metadata.description,
    vendor: entry.metadata.vendor,
    websiteUrl: entry.metadata.websiteUrl,
    documentationUrl: entry.metadata.documentationUrl,
    repositoryUrl: entry.metadata.repositoryUrl,
    sourceUrl: entry.metadata.documentationUrl ?? entry.metadata.websiteUrl ?? entry.metadata.repositoryUrl,
    primaryCategory: categories[0] ?? 'other',
    categories,
    tags: entry.metadata.tags,
    protocol: remote.transport,
    authMethod,
    authConfig: authMethod === 'api_key'
      ? { method: authMethod, headerName: remote.auth.headerName, valuePrefix: remote.auth.valuePrefix ?? '' }
      : authMethod === 'oauth2' ? oauthConfig(remote) : { method: authMethod },
    // A template is kept with its fields and never as `url`, so nothing can dial it unfilled.
    defaultTransportConfig: remote.connectionFields === undefined
      ? { transport: remote.transport, url: remote.url }
      : { transport: remote.transport, addressTemplate: remote.url, connectionFields: remote.connectionFields },
  } as const
}

export type CatalogMappedFields = ReturnType<typeof mapOwnedCatalogFields>
const MATERIAL_FIELDS = new Set(['protocol', 'authMethod', 'authConfig', 'defaultTransportConfig'])
const snakeKey = (value: string): string => value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const same = (a: unknown, b: unknown): boolean => canonicalCatalogJson(a) === canonicalCatalogJson(b)
export const hasCatalogMaterialChange = (current: McpCatalogEntry, next: CatalogMappedFields): boolean =>
  (Object.keys(next) as (keyof CatalogMappedFields)[])
    .some((key) => MATERIAL_FIELDS.has(key) && !same(current[key], next[key]))

/** Preserve explicit empty overrides and freeze an installed account's inherited connection material. */
export const mergeOwnedCatalogFields = (
  current: McpCatalogEntry,
  next: CatalogMappedFields,
  installed: boolean,
): { update: Prisma.McpCatalogEntryUpdateManyMutationInput; materialMatches: boolean } => {
  const ownership = record(current.catalogFieldOwnership)
  const previous = record(record(current.ownedCatalogEvidence).mapped)
  const update: Prisma.McpCatalogEntryUpdateManyMutationInput = {}
  let materialMatches = true
  for (const key of Object.keys(next) as (keyof CatalogMappedFields)[]) {
    const value = current[key]
    const explicitlyLocal = ownership[snakeKey(key)] === 'local' || current.curatedFields.includes(key)
    // Adoption preserves existing values. Once projected, only unchanged feed-owned values move.
    const feedOwned = current.ownedCatalogId !== null && key in previous && same(value, previous[key])
    const canUpdate = !explicitlyLocal && feedOwned && !(installed && MATERIAL_FIELDS.has(key))
    if (canUpdate && !same(value, next[key])) Object.assign(update, { [key]: next[key] })
    if (MATERIAL_FIELDS.has(key) && !same(canUpdate ? next[key] : value, next[key])) materialMatches = false
  }
  return { update, materialMatches }
}

export const ownedCatalogName = (id: string): string => `catalog-${catalogSha256(id).slice(0, 32)}`
export const ownedCatalogSlug = (entry: OwnedCatalogEntry): string => {
  const label = entry.metadata.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${label.slice(0, 60) || 'app'}-${catalogSha256(entry.id).slice(0, 12)}`
}
