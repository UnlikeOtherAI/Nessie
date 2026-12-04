import { ApiAppDefinitionSchema } from '@nessie/api-apps'
import { AppCategorySchema, GoogleCapabilityIdSchema, IntegrationSlugSchema } from '@nessie/schemas'
import { OwnedCatalogEntrySchema, OwnedCatalogRemoteSchema } from '@nessie/schemas/owned-catalog-wire'
import { z } from 'zod'

/**
 * One file per app Nessie lists as its own (`apps/<slug>.json`,
 * docs/standards/app-store.md → "Nessie's apps"). The deploy-time sync
 * (`@nessie/mcp-manage` `syncNessieApps`) reads these and writes one catalogue
 * row each; nothing else reads the files.
 *
 * The schema is closed. A field that is not declared here is refused, so a
 * typo never reaches a row as silently missing copy.
 */

const catalogId = z.string().uuid()
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
/** `McpCatalogEntry.name`, unique among the instance's public rows. */
const catalogName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/)
const text = (max: number) => z.string().trim().min(1).max(max)
const words = (max: number) => z.array(text(60)).max(max)

/** An HTTPS address with no credentials or fragment. A query is allowed (Google's sign-in asks for offline access). */
const httpsUrl = z.string().max(2048).refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash
  } catch { return false }
}, 'Use an HTTPS address without credentials or a fragment')

const distinct = <T>(values: readonly T[]): boolean => new Set(values).size === values.length

/**
 * Store copy for a built-in, first-party or product row: the fields of the
 * built-in listing as it was first typed (`BuiltinAppListing`), shared so every
 * kind but `api` and `connector` reads the same way. `api` keeps its copy in
 * its definition; `connector` keeps the owned catalogue's metadata.
 */
const listingShape = {
  /** The catalogue row's `name`. */
  name: catalogName,
  displayName: text(80),
  vendor: text(80),
  shortDescription: text(200),
  longDescription: text(2000),
  websiteUrl: httpsUrl.optional(),
  documentationUrl: httpsUrl.optional(),
  repositoryUrl: httpsUrl.optional(),
  primaryCategory: AppCategorySchema,
  /** Extra memberships beyond the primary, which the row repeats in its categories. */
  secondaryCategories: z.array(AppCategorySchema).max(3),
  tags: words(12),
  /** The words someone types when they want this app. */
  aliases: words(12),
  /** Present only for an app on the Featured shelf; its place there. */
  featuredOrder: z.number().int().min(1).max(100).optional(),
}
export const NessieAppListingSchema = z.object(listingShape).strict()
export type NessieAppListing = z.infer<typeof NessieAppListingSchema>

/** A built-in's listing: a product one of Nessie's own connectors covers, connected on its Integrations page. */
export const NessieBuiltinListingSchema = z.object({
  ...listingShape,
  integration: IntegrationSlugSchema,
  /**
   * A Google product's permissions, written onto its built-in transport. When
   * the operator has approved none of them for the Google sign-in, the row says
   * not available yet at request time instead of offering Connect
   * (docs/standards/google-workspace.md → "Approved capabilities").
   */
  googleCapabilities: z.array(GoogleCapabilityIdSchema).min(1).max(20).optional(),
  /** How the Integrations page signs the person in; the card says it before Connect. */
  authMethod: z.literal('oauth2'),
  websiteUrl: httpsUrl,
}).strict()

const ApiEntrySchema = z.object({
  catalogId,
  slug,
  kind: z.literal('api'),
  /** Exactly an API app definition (`@nessie/api-apps`), served in-process by the `api` provider. */
  definition: ApiAppDefinitionSchema,
}).strict()

const BuiltinEntrySchema = z.object({
  catalogId,
  slug,
  kind: z.literal('builtin'),
  listing: NessieBuiltinListingSchema,
}).strict()

/** A static OAuth client's endpoints and scopes, never the client: that comes from the operator or the connection. */
const StaticOAuthSchema = z.object({
  method: z.literal('oauth2'),
  authorizationUrl: httpsUrl,
  tokenUrl: httpsUrl,
  scopes: z.array(text(300)).min(1).max(50),
  resourceIndicator: z.literal(false),
  clientSource: z.literal('operator_or_instance'),
}).strict()

const FirstPartyEntrySchema = z.object({
  catalogId,
  slug,
  kind: z.literal('first_party'),
  /** The hand-written provider in `@nessie/mcp-manage` that serves this row's tools. */
  provider: z.enum(['xero', 'odoo', 'google-analytics', 'stripe', 'shopify-admin']),
  /** The vendor API documentation the provider was written against. */
  sourceUrl: httpsUrl,
  auth: z.union([
    z.object({
      method: z.literal('api_key'),
      headerName: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
      valuePrefix: z.string().max(20),
    }).strict(),
    StaticOAuthSchema,
    z.object({
      method: z.literal('oauth2'),
      grant: z.literal('client_credentials'),
      tokenUrl: z.literal('https://{store}.myshopify.com/admin/oauth/access_token'),
      scopes: z.tuple([]),
      clientSource: z.literal('operator_or_instance'),
    }).strict(),
  ]),
  listing: NessieAppListingSchema,
}).strict()

const ProductEntrySchema = z.object({
  catalogId,
  slug,
  kind: z.literal('product'),
  /** The `integrated_products` row that owns this catalogue row. */
  product: z.enum(['deep-crm', 'deep-water', 'deepsignal', 'deeptest']),
  listing: NessieAppListingSchema,
  /**
   * The row's transport, when this sync writes it rather than the product's own
   * migration: DeepCRM's MCP server at the instance's configured address
   * (`integrations.deepCrmMcpUrl`), called with a bearer credential per request.
   */
  remote: z.object({
    address: z.literal('deepcrm_mcp_url'),
    transport: z.literal('http'),
    auth: z.literal('bearer'),
    statelessMcp: z.literal(true),
    sourceUrl: httpsUrl,
  }).strict().optional(),
}).strict()

/**
 * A vendor's remote MCP server that Nessie reviewed: Nessie checked that the
 * vendor publishes the endpoint and how a person signs in, and did not test it
 * live. `metadata` and `remotes` are the owned catalogue's own shapes, so the
 * row is mapped exactly as a public catalogue row is.
 */
const ConnectorEntrySchema = z.object({
  catalogId,
  slug,
  kind: z.literal('connector'),
  /** The catalogue row's `name`. */
  name: catalogName,
  metadata: OwnedCatalogEntrySchema.shape.metadata,
  remotes: z.array(OwnedCatalogRemoteSchema).min(1).max(4),
  listing: z.object({
    /** How a person signs in, from the vendor's documentation, in the words a person reads. */
    longDescription: text(2000),
    aliases: words(12),
  }).strict(),
}).strict()

const EntryUnionSchema = z.discriminatedUnion('kind', [
  ApiEntrySchema, BuiltinEntrySchema, ConnectorEntrySchema, FirstPartyEntrySchema, ProductEntrySchema,
])

const categoriesOf = (entry: z.infer<typeof EntryUnionSchema>): readonly string[] => {
  switch (entry.kind) {
    case 'api': return entry.definition.categories
    case 'connector': return entry.metadata.categories
    default: return [entry.listing.primaryCategory, ...entry.listing.secondaryCategories]
  }
}

export const NessieAppEntrySchema = EntryUnionSchema.superRefine((entry, ctx) => {
  if (entry.kind === 'api'
    && (entry.definition.slug !== entry.slug || entry.definition.catalogId !== entry.catalogId)) {
    ctx.addIssue({ code: 'custom', path: ['definition'], message: 'The definition names a different slug or catalogue id' })
  }
  if (entry.kind === 'builtin'
    && (entry.listing.integration === 'google-workspace') !== (entry.listing.googleCapabilities !== undefined)) {
    // A Google product without its permissions would never read as not available yet.
    ctx.addIssue({ code: 'custom', path: ['listing', 'googleCapabilities'],
      message: 'A Google Workspace built-in names its Google permissions, and only it does' })
  }
  if (entry.kind === 'product' && (entry.product === 'deep-crm') !== (entry.remote !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['remote'], message: 'Only DeepCRM carries its remote here' })
  }
  if (entry.kind === 'connector') {
    for (const [index, remote] of entry.remotes.entries()) {
      // Nessie reviewed how a person signs in; an undeclared sign-in is not reviewed.
      if (remote.auth.method === 'unknown') {
        ctx.addIssue({ code: 'custom', path: ['remotes', index, 'auth', 'method'], message: 'Declare the sign-in' })
      }
    }
    const invalid = entry.metadata.categories.filter((value) => !AppCategorySchema.safeParse(value).success)
    if (invalid.length || entry.metadata.categories.length === 0 || entry.metadata.categories.length > 4) {
      ctx.addIssue({ code: 'custom', path: ['metadata', 'categories'], message: 'Name one to four Apps categories' })
    }
  }
  if (!distinct(categoriesOf(entry))) {
    ctx.addIssue({ code: 'custom', path: ['categories'], message: 'A category appears twice' })
  }
})
export type NessieAppEntry = z.infer<typeof NessieAppEntrySchema>
export type NessieApiAppEntry = Extract<NessieAppEntry, { kind: 'api' }>
export type NessieBuiltinAppEntry = Extract<NessieAppEntry, { kind: 'builtin' }>
export type NessieConnectorAppEntry = Extract<NessieAppEntry, { kind: 'connector' }>
export type NessieFirstPartyAppEntry = Extract<NessieAppEntry, { kind: 'first_party' }>
export type NessieProductAppEntry = Extract<NessieAppEntry, { kind: 'product' }>

/** The catalogue row's `name`: an API app's is its slug, as it has been since the first API app row. */
export const nessieAppCatalogName = (entry: NessieAppEntry): string => {
  switch (entry.kind) {
    case 'api': return entry.slug
    case 'connector': return entry.name
    default: return entry.listing.name
  }
}

/** Every entry once: catalogue ids, slugs and catalogue names are each unique across the manifest. */
export const NessieAppManifestSchema = z.object({
  entries: z.array(NessieAppEntrySchema).min(1).max(1000),
}).strict().superRefine((manifest, ctx) => {
  const keys: Array<[string, (entry: NessieAppEntry) => string]> = [
    ['catalogue id', (entry) => entry.catalogId], ['slug', (entry) => entry.slug], ['name', nessieAppCatalogName],
  ]
  for (const [label, keyOf] of keys) {
    const seen = new Set<string>()
    for (const entry of manifest.entries) {
      const key = keyOf(entry)
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['entries'], message: `Two entries share the ${label} ${key}` })
      seen.add(key)
    }
  }
})
export type NessieAppManifest = z.infer<typeof NessieAppManifestSchema>
