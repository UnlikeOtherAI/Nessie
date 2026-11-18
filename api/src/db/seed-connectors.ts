import { Prisma, type PrismaClient } from '@prisma/client'
import { DEFAULT_DEEPCRM_MCP_URL, DeepCrmMcpUrlSchema } from '@nessie/config'
import { API_APP_DEFINITIONS, type ApiAppDefinition } from '@nessie/api-apps'
import {
  McpOAuth2AuthConfigSchema,
  ODOO_CATALOG_ID,
  GOOGLE_ANALYTICS_CATALOG_ID,
  type GoogleCapabilityId,
  type IntegrationSlug,
  type McpFirstPartyProvider,
  type McpOAuth2AuthConfig,
} from '@nessie/schemas'
import {
  XERO_OAUTH_AUTHORIZATION_URL,
  XERO_OAUTH_SCOPES,
  XERO_OAUTH_TOKEN_URL,
  XERO_PROVIDER,
} from '@nessie/xero-connect'

import { BUILTIN_APP_LISTINGS } from './builtin-apps.js'

/**
 * Seed the public App Store with real, reachable MCP connectors so the
 * store isn't empty on a fresh install and the install → invoke path can be
 * exercised end to end.
 *
 * Spec: `docs/done/2026-05-30-mcp-store-publishing-approval.md`.
 *
 * Seeded entries are `public` + `published` and ownerless (they belong to the
 * store, not a user). `createdBy` is attributed to the first `owner`-role
 * member when one exists, falling back to a stable nil UUID so the seed works
 * before any account is bootstrapped. Idempotent: keyed on deterministic ids.
 *
 * This seed is also the only writer of a first-party entry (Xero, Odoo,
 * Google Analytics and every API app) and of a built-in app (Gmail and the
 * others in `builtin-apps.ts`): every person-facing catalogue and instance
 * write refuses the `first_party` and `builtin` transports
 * (`assertUserAuthoredMcpTransportSafe`).
 */

const NIL_UUID = '00000000-0000-0000-0000-000000000000'
export const DEEPCRM_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'
export const XERO_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000004'
export { ODOO_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID } from '@nessie/schemas'

/**
 * A static OAuth entry as the catalogue row holds it: the provider's fixed
 * endpoints and scopes, and never a client. Where the client comes from is
 * `clientSource` (an instance's own app or the operator's), resolved at
 * sign-in; a secret has no place on a row every member can read.
 */
type SeedStaticOAuth = Omit<McpOAuth2AuthConfig, 'clientId' | 'clientSecret'>

type SeedConnector = {
  id: string
  name: string
  label: string
  description: string
  authMethod?: 'bearer' | 'none' | 'api_key' | 'basic' | 'oauth2'
  /** A static OAuth entry; its method is the row's `authMethod`. */
  oauth?: SeedStaticOAuth
  vendor: string
  sourceUrl?: string | null
  /** MCP endpoint, stored as the catalog default transport when known. */
  url?: string
  /**
   * A first-party connector: tools are Nessie's own code, dispatched
   * in-process, so the default transport names the provider and no URL.
   */
  firstParty?: Exclude<McpFirstPartyProvider, 'api'>
  /** An API app (`@nessie/api-apps`): the `api` provider serves this definition in-process. */
  apiApp?: ApiAppDefinition
  /**
   * A built-in app: a listing of one of Nessie's own connectors, connected on
   * the named Integrations page. It has no tools and is never dialled.
   */
  builtin?: IntegrationSlug
  /** A built-in Google product's permissions, written on its transport for the Apps row's availability. */
  builtinGoogleCapabilities?: readonly GoogleCapabilityId[]
  /** Informational for a first-party or built-in entry; nothing dials by it. */
  protocol: 'http' | 'sse'
  locked?: boolean
  /** A stateless MCP 2026-07-28 server: its connections carry the request metadata. */
  statelessMcp?: true
}

/**
 * Context7 (Upstash) — a public, no-auth HTTP MCP server that serves
 * up-to-date library documentation. Chosen as the seed connector precisely
 * because it needs no credentials, so a freshly seeded store is immediately
 * installable and invokable.
 */
const SEED_CONNECTORS: SeedConnector[] = [
  {
    id: ODOO_CATALOG_ID, name: 'odoo', label: 'Odoo',
    description: 'Read Odoo records, search business data and inspect model fields with your account permissions.',
    authMethod: 'api_key', vendor: 'Odoo',
    sourceUrl: 'https://www.odoo.com/documentation/19.0/developer/reference/external_api.html',
    firstParty: 'odoo', protocol: 'http',
  },
  {
    id: GOOGLE_ANALYTICS_CATALOG_ID, name: 'google-analytics', label: 'Google Analytics',
    description: 'Read GA4 accounts, property metadata, historical reports and realtime activity.',
    oauth: {
      method: 'oauth2',
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&prompt=consent',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
      resourceIndicator: false, clientSource: 'operator_or_instance',
    },
    vendor: 'Google', sourceUrl: 'https://developers.google.com/analytics/devguides/reporting/data/v1',
    firstParty: 'google-analytics', protocol: 'http',
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000001',
    name: 'context7',
    label: 'Context7',
    description:
      'Up-to-date code documentation and examples for libraries and frameworks, '
      + 'served over a public no-auth HTTP MCP endpoint.',
    vendor: 'Upstash',
    sourceUrl: 'https://github.com/upstash/context7',
    protocol: 'http',
    url: 'https://mcp.context7.com/mcp',
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000002',
    name: 'deep-agent-crawl',
    label: 'deep.agent Crawl',
    description:
      'Self-hosted deep.agent web scanning and crawling over MCP. Install with '
      + 'a reachable SSE endpoint such as https://deep-agent.example.com/mcp/sse.',
    authMethod: 'bearer',
    vendor: 'deep.agent',
    sourceUrl: 'https://deep.agent',
    protocol: 'sse',
  },
  {
    // A managed first-party product (`deep-crm`): the team's Clients CRM
    // choice provisions its instance with Nessie's app key, and every call
    // carries the acting person's UOA delegation — never a per-user OAuth
    // connection (docs/plans/2026-09-28-deepcrm-agent-tools).
    id: DEEPCRM_CATALOG_ID,
    name: 'deep-crm',
    label: 'DeepCRM',
    description:
      'Customer records in the selected UOA team, accessed with your own '
      + 'direct UOA sign-in. DeepCRM applies current record visibility.',
    authMethod: 'bearer',
    vendor: 'UnlikeOtherAI',
    sourceUrl: 'https://deepcrm.live',
    protocol: 'http',
    url: DEFAULT_DEEPCRM_MCP_URL,
    statelessMcp: true,
  },
  {
    // Nessie's own Xero connector (docs/standards/xero.md): a catalogue app,
    // not a managed product, whose tools run in-process behind a request
    // sender. Its current tools need no payment, bank, journal, payroll or feed scope.
    id: XERO_CATALOG_ID,
    name: XERO_PROVIDER,
    label: 'Xero',
    description:
      'Read the Xero books, prepare draft supplier bills and attach receipts. '
      + 'The named draft tools save drafts for review.',
    oauth: {
      method: 'oauth2',
      authorizationUrl: XERO_OAUTH_AUTHORIZATION_URL,
      tokenUrl: XERO_OAUTH_TOKEN_URL,
      scopes: [...XERO_OAUTH_SCOPES],
      resourceIndicator: false,
      clientSource: 'operator_or_instance',
    },
    vendor: 'Xero',
    sourceUrl: 'https://developer.xero.com/documentation/api/accounting/overview',
    firstParty: XERO_PROVIDER,
    protocol: 'http',
  },
  // One row per product a Nessie connector covers, from the one typed list.
  ...BUILTIN_APP_LISTINGS.map((app): SeedConnector => ({
    id: app.id, name: app.name, label: app.displayName, description: app.shortDescription,
    authMethod: app.authMethod, vendor: app.vendor, sourceUrl: app.websiteUrl,
    builtin: app.integration, protocol: 'http',
    ...(app.googleCapabilities ? { builtinGoogleCapabilities: app.googleCapabilities } : {}),
  })),
]

/**
 * An API app's row, written from its definition rather than a second copy of
 * the same facts. The catalogue's sign-in vocabulary has no credential-in-the-
 * address method, so a path token is a `bearer` row: a token a person pastes,
 * which the executor places as the definition says. An OAuth app's addresses
 * may be templates; `startOAuth` fills them from the connection's fields.
 */
const apiAppConnector = (definition: ApiAppDefinition): SeedConnector => {
  const { auth } = definition
  const row = {
    id: definition.catalogId, name: definition.slug, label: definition.name,
    description: definition.listing.shortDescription,
    vendor: definition.vendor, sourceUrl: definition.documentation, apiApp: definition, protocol: 'http' as const,
  }
  if (auth.method !== 'oauth2') return { ...row, authMethod: auth.method === 'path_token' ? 'bearer' : auth.method }
  const oauth: SeedStaticOAuth = {
    method: 'oauth2', authorizationUrl: auth.authorizationUrl, tokenUrl: auth.tokenUrl,
    scopes: [...auth.scopes], resourceIndicator: false, clientSource: auth.clientSource,
  }
  return { ...row, oauth }
}

const authConfigFor = (connector: SeedConnector): Prisma.InputJsonObject => {
  const auth = connector.apiApp?.auth
  if (auth?.method === 'api_key') return { method: 'api_key', headerName: auth.headerName, valuePrefix: auth.valuePrefix }
  if (auth && auth.method !== 'oauth2') return { method: connector.authMethod ?? 'none' }
  if (connector.authMethod === 'api_key') return { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' }
  if (!connector.oauth) return { method: connector.authMethod ?? 'none' }
  // Validated against the catalogue contract so a seeded entry is one every
  // reader of `authConfig` accepts, and written exactly as declared.
  McpOAuth2AuthConfigSchema.strict().parse(connector.oauth)
  return { ...connector.oauth }
}

const transportConfigFor = (connector: SeedConnector, url: string | undefined): Prisma.InputJsonObject => {
  if (connector.apiApp) return { transport: 'first_party', provider: 'api', definition: connector.apiApp.slug }
  if (connector.firstParty) return { transport: 'first_party', provider: connector.firstParty }
  if (connector.builtin) {
    return {
      transport: 'builtin', integration: connector.builtin,
      ...(connector.builtinGoogleCapabilities ? { googleCapabilities: [...connector.builtinGoogleCapabilities] } : {}),
    }
  }
  return url
    ? { transport: connector.protocol, url, ...(connector.statelessMcp ? { statelessMcp: true } : {}) }
    : {}
}

const resolveSeedAuthor = async (prisma: PrismaClient): Promise<string> => {
  const owner = await prisma.organizationMember.findFirst({
    where: { role: 'owner' },
    orderBy: { id: 'asc' },
    select: { userId: true },
  })
  return owner?.userId ?? NIL_UUID
}

const isPublicNameCollision = (error: unknown): boolean => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false
  const target = error.meta?.target
  return Array.isArray(target) && target.length === 1 && target[0] === 'name'
}

export const seedPublicConnectors = async (
  prisma: PrismaClient,
  deepCrmMcpUrl = DEFAULT_DEEPCRM_MCP_URL,
): Promise<{ seeded: number }> => {
  DeepCrmMcpUrlSchema.parse(deepCrmMcpUrl)
  const createdBy = await resolveSeedAuthor(prisma)
  let seeded = 0

  for (const connector of [...SEED_CONNECTORS, ...API_APP_DEFINITIONS.map(apiAppConnector)]) {
    const url = connector.id === DEEPCRM_CATALOG_ID ? deepCrmMcpUrl : connector.url
    const transportConfig = transportConfigFor(connector, url)
    const authMethod = connector.oauth ? 'oauth2' : connector.authMethod ?? 'none'
    const authConfig = authConfigFor(connector)
    const material = {
      name: connector.name,
      label: connector.label,
      description: connector.description,
      vendor: connector.vendor,
      sourceUrl: connector.sourceUrl ?? null,
      protocol: connector.protocol,
      authMethod,
      authConfig,
      defaultTransportConfig: transportConfig,
      visibility: 'public',
      status: 'published',
      locked: connector.locked ?? false,
      ...(connector.builtin ? { distribution: 'builtin' as const } : {}),
    } satisfies Prisma.McpCatalogEntryUpdateManyMutationInput
    // A public name can already belong to another catalog identity. The
    // database arbitrates both unique keys; the seed never adopts by name.
    const inserted = await prisma.mcpCatalogEntry.createMany({
      data: {
        ...material,
        id: connector.id,
        organizationId: null,
        ownerUserId: null,
        createdBy,
      },
      skipDuplicates: true,
    })
    if (inserted.count > 0) {
      seeded += inserted.count
      continue
    }
    try {
      const updated = await prisma.mcpCatalogEntry.updateMany({
        // This predicate also fences adoption between insertion and update.
        where: { id: connector.id, organizationId: null, ownerUserId: null, ownedCatalogId: null },
        data: material,
      })
      seeded += updated.count
    } catch (error) {
      // A renamed canonical row may now share its original name with a
      // different public row. Its failed update is atomic; retain both.
      if (!isPublicNameCollision(error)) throw error
    }
  }

  // The `deep-crm` product row (migration 20260929100000) names this entry as
  // its catalog, which is what makes the pair a managed product. On a fresh
  // database the migration ran before this entry existed, so link it here.
  const deepCrm = await prisma.mcpCatalogEntry.findFirst({
    where: { id: DEEPCRM_CATALOG_ID, organizationId: null, ownerUserId: null, visibility: 'public' },
    select: { id: true },
  })
  if (deepCrm) {
    await prisma.integratedProduct.updateMany({
      where: { slug: 'deep-crm', mcpCatalogEntryId: null },
      data: { mcpCatalogEntryId: deepCrm.id },
    })
  }

  return { seeded }
}
