import type {
  McpAppCategory,
  McpAppDistribution,
  McpCatalogAuthMethod,
  McpCatalogProtocol,
  NessieAppKind,
  Prisma,
} from '@prisma/client'
import type {
  NessieApiAppEntry,
  NessieAppEntry,
  NessieAppListing,
  NessieConnectorAppEntry,
  NessieFirstPartyAppEntry,
  NessieProductAppEntry,
} from '@nessie/nessie-apps'
import { McpOAuth2AuthConfigSchema } from '@nessie/schemas'

import { mapOwnedCatalogFields, selectCatalogRemote } from '../owned-catalog/mapping.js'
import { canonicalCatalogJson, catalogSha256 } from '../owned-catalog/material.js'

/**
 * What one manifest entry writes to its catalogue row
 * (docs/standards/app-store.md → "Nessie's apps"). A connector goes through
 * the owned catalogue's own mapping (`mapOwnedCatalogFields`), so its transport
 * and sign-in reach the row exactly as a public catalogue row's do; Nessie's
 * provenance is the difference. The other kinds are Nessie's own code, and
 * their rows say so.
 *
 * `material` is the connection: protocol, sign-in and transport. A product
 * whose transport its own migration owns (Deep Water, DeepSignal, DeepTest)
 * has none here, and the sync never touches those columns.
 */

type Json = Prisma.InputJsonValue
/** The connection and its catalogue identity: whoever owns these owns how the app is reached. */
export type NessieAppMaterialColumns = {
  label: string
  description: string
  vendor: string | null
  sourceUrl: string | null
  visibility: 'public'
  status: 'published'
  protocol: McpCatalogProtocol
  authMethod: McpCatalogAuthMethod
  authConfig: Json
  defaultTransportConfig: Json
  distribution: McpAppDistribution
}
/** What the store shows, and the provenance that says the row is Nessie's. */
export type NessieAppListingColumns = {
  nessieAppKind: NessieAppKind
  nessieAppRetiredAt: null
  appSource: 'nessie'
  moderationState: 'approved'
  trustLevel: 'nessie' | 'verified'
  contentOrigin: 'nessie' | null
  displayName: string
  shortDescription: string
  longDescription: string
  websiteUrl: string | null
  documentationUrl: string | null
  repositoryUrl: string | null
  primaryCategory: McpAppCategory
  categories: McpAppCategory[]
  tags: string[]
  aliases: string[]
  featured: boolean
  featuredOrder: number | null
}
export type NessieAppRowMaterial = {
  material: NessieAppMaterialColumns | null
  listing: NessieAppListingColumns
  /** True for a vendor's remote: its connection material freezes once a connection inherits it. */
  remote: boolean
}

export type NessieAppSyncContext = {
  /** The instance's DeepCRM MCP address (`integrations.deepCrmMcpUrl`). */
  deepCrmMcpUrl: string
}

const json = (value: unknown): Json => value as Json

/** Store fields every Nessie row carries, whatever its kind. */
const provenance = (entry: NessieAppEntry, made: boolean): Pick<NessieAppListingColumns,
  'nessieAppKind' | 'nessieAppRetiredAt' | 'appSource' | 'moderationState' | 'trustLevel' | 'contentOrigin'> => ({
  nessieAppKind: entry.kind,
  nessieAppRetiredAt: null,
  appSource: 'nessie',
  moderationState: 'approved',
  // A connector is the vendor's own server; `verified` is the store's legacy word for a listing Nessie checked.
  trustLevel: made ? 'nessie' : 'verified',
  contentOrigin: made ? 'nessie' : null,
})

type ListingCopy = Omit<NessieAppListingColumns, keyof ReturnType<typeof provenance>>
const listingFields = (listing: NessieAppListing): ListingCopy => ({
  displayName: listing.displayName,
  shortDescription: listing.shortDescription,
  longDescription: listing.longDescription,
  websiteUrl: listing.websiteUrl ?? null,
  documentationUrl: listing.documentationUrl ?? null,
  repositoryUrl: listing.repositoryUrl ?? null,
  primaryCategory: listing.primaryCategory,
  // The primary is repeated so `categories` holds every category the app belongs to.
  categories: [listing.primaryCategory, ...listing.secondaryCategories],
  tags: [...listing.tags],
  aliases: [...listing.aliases],
  featured: listing.featuredOrder !== undefined,
  featuredOrder: listing.featuredOrder ?? null,
})

/** The catalogue row's columns for a published, instance-wide Nessie row. */
const publishedRow = (
  label: string, description: string, vendor: string | null, sourceUrl: string | null,
): Pick<NessieAppMaterialColumns, 'label' | 'description' | 'vendor' | 'sourceUrl' | 'visibility' | 'status'> => ({
  label, description, vendor, sourceUrl, visibility: 'public', status: 'published',
})

/**
 * An API app's sign-in as the catalogue row holds it. The catalogue's
 * vocabulary has no credential-in-the-address method, so a path token is a
 * `bearer` row the executor places as the definition says; an OAuth app's
 * addresses may be templates `startOAuth` fills from the connection's fields.
 */
const apiAppAuth = (definition: NessieApiAppEntry['definition']): Pick<NessieAppMaterialColumns, 'authMethod' | 'authConfig'> => {
  const { auth } = definition
  switch (auth.method) {
    case 'api_key':
      return { authMethod: 'api_key', authConfig: { method: 'api_key', headerName: auth.headerName, valuePrefix: auth.valuePrefix } }
    case 'oauth2':
      return { authMethod: 'oauth2', authConfig: json(McpOAuth2AuthConfigSchema.strict().parse({
        method: 'oauth2', authorizationUrl: auth.authorizationUrl, tokenUrl: auth.tokenUrl, scopes: [...auth.scopes],
        resourceIndicator: false, clientSource: auth.clientSource,
      })) }
    case 'path_token':
      return { authMethod: 'bearer', authConfig: { method: 'bearer' } }
    default:
      return { authMethod: auth.method, authConfig: { method: auth.method } }
  }
}

const apiRow = (entry: NessieApiAppEntry): NessieAppRowMaterial => {
  const { definition } = entry
  const [primaryCategory, ...secondaryCategories] = definition.categories
  if (!primaryCategory) throw new Error(`Nessie app ${entry.slug} has no category`)
  return {
    remote: false,
    material: {
      ...publishedRow(definition.name, definition.listing.shortDescription, definition.vendor,
        definition.documentation),
      protocol: 'http',
      ...apiAppAuth(definition),
      // The reviewed definition travels with the row: the `api` provider reads it from here (`firstPartySourceOf`).
      defaultTransportConfig: json({ transport: 'first_party', provider: 'api', definition: entry.slug, app: definition }),
      distribution: 'remote',
    },
    listing: {
      ...provenance(entry, true),
      displayName: definition.name,
      shortDescription: definition.listing.shortDescription,
      longDescription: definition.listing.longDescription,
      websiteUrl: definition.website,
      documentationUrl: definition.documentation,
      repositoryUrl: null,
      primaryCategory,
      categories: [primaryCategory, ...secondaryCategories],
      tags: [...definition.listing.tags],
      aliases: [...definition.listing.aliases],
      featured: false,
      featuredOrder: null,
    },
  }
}

const firstPartyRow = (entry: NessieFirstPartyAppEntry): NessieAppRowMaterial => ({
  remote: false,
  material: {
    ...publishedRow(entry.listing.displayName, entry.listing.shortDescription, entry.listing.vendor, entry.sourceUrl),
    protocol: 'http',
    authMethod: entry.auth.method,
    authConfig: entry.auth.method === 'oauth2'
      // Validated against the catalogue contract so every reader of `authConfig` accepts it.
      ? json(McpOAuth2AuthConfigSchema.strict().parse(entry.auth))
      : { method: 'api_key', headerName: entry.auth.headerName, valuePrefix: entry.auth.valuePrefix },
    defaultTransportConfig: { transport: 'first_party', provider: entry.provider },
    distribution: 'remote',
  },
  listing: { ...provenance(entry, true), ...listingFields(entry.listing) },
})

const productRow = (entry: NessieProductAppEntry, context: NessieAppSyncContext): NessieAppRowMaterial => ({
  remote: false,
  material: entry.remote ? {
    ...publishedRow(entry.listing.displayName, entry.listing.shortDescription, entry.listing.vendor,
      entry.remote.sourceUrl),
    protocol: entry.remote.transport,
    authMethod: entry.remote.auth,
    authConfig: { method: entry.remote.auth },
    // A stateless MCP 2026-07-28 server: its connections carry the request metadata.
    defaultTransportConfig: { transport: entry.remote.transport, url: context.deepCrmMcpUrl, statelessMcp: true },
    distribution: 'remote',
  } : null,
  listing: { ...provenance(entry, true), ...listingFields(entry.listing) },
})

const connectorRow = (entry: NessieConnectorAppEntry): NessieAppRowMaterial => {
  const remote = selectCatalogRemote(entry)
  if (!remote) throw new Error(`Nessie app ${entry.slug} has no remote Nessie can connect`)
  const mapped = mapOwnedCatalogFields(entry, remote)
  return {
    remote: true,
    material: {
      label: mapped.label,
      description: mapped.description,
      vendor: mapped.vendor,
      sourceUrl: mapped.sourceUrl,
      visibility: 'public',
      status: 'published',
      protocol: mapped.protocol,
      authMethod: mapped.authMethod,
      authConfig: json(mapped.authConfig),
      defaultTransportConfig: json(mapped.defaultTransportConfig),
      distribution: 'remote',
    },
    listing: {
      ...provenance(entry, false),
      displayName: mapped.displayName,
      shortDescription: mapped.shortDescription,
      longDescription: entry.listing.longDescription,
      websiteUrl: mapped.websiteUrl,
      documentationUrl: mapped.documentationUrl,
      repositoryUrl: mapped.repositoryUrl,
      primaryCategory: mapped.primaryCategory,
      categories: mapped.categories,
      tags: [...mapped.tags],
      aliases: [...entry.listing.aliases],
      featured: false,
      featuredOrder: null,
    },
  }
}

export const nessieAppRowMaterial = (entry: NessieAppEntry, context: NessieAppSyncContext): NessieAppRowMaterial => {
  switch (entry.kind) {
    case 'api': return apiRow(entry)
    case 'builtin': return {
      remote: false,
      material: {
        ...publishedRow(entry.listing.displayName, entry.listing.shortDescription, entry.listing.vendor,
          entry.listing.websiteUrl),
        // Informational: a built-in has no tools and is never dialled.
        protocol: 'http',
        authMethod: entry.listing.authMethod,
        authConfig: { method: entry.listing.authMethod },
        defaultTransportConfig: {
          transport: 'builtin',
          integration: entry.listing.integration,
          // Read at request time against the operator's approved Google permissions (`builtinAppsNotEnabled`).
          ...(entry.listing.googleCapabilities ? { googleCapabilities: [...entry.listing.googleCapabilities] } : {}),
        },
        distribution: 'builtin',
      },
      listing: { ...provenance(entry, true), ...listingFields(entry.listing) },
    }
    case 'first_party': return firstPartyRow(entry)
    case 'product': return productRow(entry, context)
    case 'connector': return connectorRow(entry)
  }
}

/** The hash of what a row holds for its entry: equal hashes mean the row is already what the manifest says. */
export const nessieAppRowHash = (row: Pick<NessieAppRowMaterial, 'material' | 'listing'>): string =>
  catalogSha256(canonicalCatalogJson({ material: row.material, listing: row.listing }))
