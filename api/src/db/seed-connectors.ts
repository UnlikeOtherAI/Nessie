import type { PrismaClient } from '@prisma/client'
import { DEFAULT_DEEPCRM_MCP_URL, DeepCrmMcpUrlSchema } from '@nessie/config'

/**
 * Seed the public App Store with real, reachable MCP connectors so the
 * store isn't empty on a fresh install and the install → invoke path can be
 * exercised end to end.
 *
 * Spec: `docs/plans/2026-05-30-mcp-store-publishing-approval.md`.
 *
 * Seeded entries are `public` + `published` and ownerless (they belong to the
 * store, not a user). `createdBy` is attributed to the first `owner`-role
 * member when one exists, falling back to a stable nil UUID so the seed works
 * before any account is bootstrapped. Idempotent: keyed on deterministic ids.
 */

const NIL_UUID = '00000000-0000-0000-0000-000000000000'
export const DEEPCRM_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'

type SeedConnector = {
  id: string
  name: string
  label: string
  description: string
  authMethod?: 'bearer' | 'none' | 'oauth2'
  vendor: string
  sourceUrl?: string | null
  /** MCP endpoint, stored as the catalog default transport when known. */
  url?: string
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
]

const resolveSeedAuthor = async (prisma: PrismaClient): Promise<string> => {
  const owner = await prisma.organizationMember.findFirst({
    where: { role: 'owner' },
    orderBy: { id: 'asc' },
    select: { userId: true },
  })
  return owner?.userId ?? NIL_UUID
}

export const seedPublicConnectors = async (
  prisma: PrismaClient,
  deepCrmMcpUrl = DEFAULT_DEEPCRM_MCP_URL,
): Promise<{ seeded: number }> => {
  DeepCrmMcpUrlSchema.parse(deepCrmMcpUrl)
  const createdBy = await resolveSeedAuthor(prisma)
  let seeded = 0

  for (const connector of SEED_CONNECTORS) {
    const url = connector.id === DEEPCRM_CATALOG_ID ? deepCrmMcpUrl : connector.url
    // The upsert's `update` rewrites an existing row too, so a deployment's
    // next seed run carries the flag onto the production DeepCRM entry.
    const transportConfig = url
      ? { transport: connector.protocol, url, ...(connector.statelessMcp ? { statelessMcp: true } : {}) }
      : {}
    const authMethod = connector.authMethod ?? 'none'
    const authConfig = { method: authMethod }
    await prisma.mcpCatalogEntry.upsert({
      where: { id: connector.id },
      update: {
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
      },
      create: {
        id: connector.id,
        organizationId: null,
        name: connector.name,
        label: connector.label,
        description: connector.description,
        protocol: connector.protocol,
        authMethod,
        authConfig,
        defaultTransportConfig: transportConfig,
        vendor: connector.vendor,
        sourceUrl: connector.sourceUrl ?? null,
        status: 'published',
        visibility: 'public',
        locked: connector.locked ?? false,
        ownerUserId: null,
        createdBy,
      },
    })
    seeded += 1
  }

  // The `deep-crm` product row (migration 20260929100000) names this entry as
  // its catalog, which is what makes the pair a managed product. On a fresh
  // database the migration ran before this entry existed, so link it here.
  await prisma.integratedProduct.updateMany({
    where: { slug: 'deep-crm', mcpCatalogEntryId: null },
    data: { mcpCatalogEntryId: DEEPCRM_CATALOG_ID },
  })

  return { seeded }
}
