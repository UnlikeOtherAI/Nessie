import type {
  McpAppCategory,
  McpAppTrustLevel,
  PrismaClient,
} from '@prisma/client'
import { ODOO_CATALOG_ID, GOOGLE_ANALYTICS_CATALOG_ID } from '@nessie/schemas'
import { API_APP_DEFINITIONS, type ApiAppDefinition } from '@nessie/api-apps'

import { BUILTIN_APP_LISTINGS, builtinAppCopy, type BuiltinAppGates, type BuiltinAppListing } from './builtin-apps.js'

/**
 * Give every connector that already exists a real App Store presence.
 *
 * The store is a second face on `mcp_catalog_entries`, not a second catalogue
 * (`api/prisma/migrations/20260829090000_mcp_app_store_catalogue`), so this
 * seed **enriches** rows other code already created — the public connectors
 * from `seed-connectors.ts` (DeepCRM's among them) and the first-party products
 * from their own migrations. It never inserts a catalogue row: transport, protocol,
 * and auth belong to whoever owns the connector, and a second definition here
 * would be a fork of them. A listing whose row is absent is reported, not
 * invented. `buildme` is deliberately missing from this list — its manifest
 * carries `catalogTemplate: null` because it is link-only until BuildMe
 * publishes a board API, so it has no catalogue row to enrich.
 *
 * Copy rule (`docs/plans/2026-08-29-apps-catalogue/ux-design-detail-and-connect.md`):
 * descriptions say what a person's agents can now do. No endpoints, no
 * transports, no auth vocabulary — the card and the hero are both product
 * surfaces, not connector inspectors.
 */

type AppListing = {
  /** Fixed catalogue id from the migration or seed that created the row. */
  id: string
  /** Catalogue `name` — the fallback key; see `resolveCatalogEntry`. */
  name: string
  /**
   * `integrated_products.slug` for the three first-party products, which own
   * their catalogue row through that link. Absent for the public connectors
   * `seed-connectors.ts` writes without a product row (Xero among them).
   */
  productSlug?: string
  slug: string
  displayName: string
  shortDescription: string
  longDescription: string
  websiteUrl?: string
  documentationUrl?: string
  repositoryUrl?: string
  primaryCategory: McpAppCategory
  /** Extra memberships beyond the primary, which is added back on write. */
  secondaryCategories: McpAppCategory[]
  tags: string[]
  /** Curated synonyms: the words someone actually types when they want this. */
  aliases: string[]
  trustLevel: McpAppTrustLevel
  /**
   * Present iff the app belongs on the Featured shelf. Order and membership
   * are one field so they cannot disagree — a featured app with no order
   * sorts arbitrarily, which is worse than not being featured. The sequence
   * mirrors `integrated_products.sort_order` (10 / 15 / 20) rather than
   * inventing a second opinion about which product leads.
   */
  featuredOrder?: number
  /**
   * A built-in app (`builtin-apps.ts`): a listing of one of Nessie's own
   * connectors, made by Nessie, that connects on its Integrations page.
   */
  builtin?: true
}

const APP_LISTINGS: AppListing[] = [
  {
    id: ODOO_CATALOG_ID,
    name: 'odoo', slug: 'odoo', displayName: 'Odoo',
    shortDescription: 'Let your agents search and read Odoo business records with your account permissions.',
    longDescription: 'Connect Odoo 19 or later with a server address and API key. Your agents can find models, '
      + 'inspect fields, search and count records, and read selected records. Odoo applies your account permissions. '
      + 'This connection reads data; it does not create or change records.',
    websiteUrl: 'https://www.odoo.com', primaryCategory: 'crm_sales', secondaryCategories: ['productivity', 'finance'],
    tags: ['erp', 'crm', 'sales', 'inventory', 'records'], aliases: ['odoo', 'erp'], trustLevel: 'nessie',
  },
  {
    id: GOOGLE_ANALYTICS_CATALOG_ID,
    name: 'google-analytics', slug: 'google-analytics', displayName: 'Google Analytics',
    shortDescription: 'Let your agents report on GA4 traffic, events and realtime activity.',
    longDescription: 'Connect your Google account to list accessible Analytics accounts and properties, inspect '
      + 'available dimensions and metrics, and run historical or realtime GA4 reports. Your agents can compare '
      + 'traffic and events without changing property configuration.',
    websiteUrl: 'https://analytics.google.com', primaryCategory: 'analytics', secondaryCategories: ['marketing'],
    tags: ['analytics', 'ga4', 'traffic', 'reports', 'events'], aliases: ['google analytics', 'ga4'], trustLevel: 'nessie',
  },
  {
    id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d111',
    name: 'deep-water',
    productSlug: 'deep-water',
    slug: 'deep-water',
    // 'Deep Water' is the name the product row, and the
    // plugin manifest all use; the store must not be the one surface that
    // renames it.
    displayName: 'Deep Water',
    shortDescription:
      'Ask a research question and get a written, cited report back — the searching, '
      + 'reading, and cross-checking happens for you.',
    longDescription:
      'Deep Water takes a question that would cost you an afternoon of tabs — a market, '
      + 'a vendor, a technical trade-off, a regulation that just changed — and works it '
      + 'properly: it searches, reads what it finds, follows the threads that matter, and '
      + 'comes back with a written report and the sources behind every claim.\n\n'
      + 'Your agents can launch a run from inside a conversation and file the finished '
      + 'report into Knowledge, so the research ends up beside the work it was for instead '
      + 'of in somebody\'s notes. Long runs continue in the background and report back when '
      + 'they land.',
    primaryCategory: 'ai_search',
    secondaryCategories: ['productivity'],
    tags: ['research', 'reports', 'sources', 'citations', 'analysis'],
    aliases: [
      'research',
      'deep research',
      'deepwater',
      'literature review',
      'market research',
      'due diligence',
      'report',
    ],
    trustLevel: 'nessie',
    featuredOrder: 1,
  },
  {
    id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d114',
    name: 'deepsignal',
    productSlug: 'deepsignal',
    slug: 'deepsignal',
    displayName: 'DeepSignal',
    shortDescription:
      'Keeps watch on the things you decided matter and tells you when something changes, '
      + 'before you would have noticed yourself.',
    longDescription:
      'DeepSignal holds a standing watch over the subjects you name — a market, a '
      + 'competitor, an account, a piece of regulation — and surfaces only what changed and '
      + 'why it matters to the objective you set for it.\n\n'
      + 'Rather than another feed to read, you get a short digest of the signals worth a '
      + 'decision. Mark one done, snooze it, or ask for the reasoning in your own words; it '
      + 'answers in its own conversation, so following a signal into a question and back out '
      + 'again stays one thread instead of three tools.',
    websiteUrl: 'https://deepsignal.live',
    primaryCategory: 'ai_search',
    secondaryCategories: ['analytics'],
    tags: ['monitoring', 'alerts', 'signals', 'insights', 'decisions'],
    aliases: [
      'signals',
      'monitoring',
      'alerts',
      'watch',
      'insights',
      'deepsignal',
      'market intelligence',
      'competitor tracking',
    ],
    trustLevel: 'nessie',
    featuredOrder: 2,
  },
  {
    id: '8f3a5a00-0e64-4d10-a517-0d0b69c1d112',
    name: 'deeptest',
    productSlug: 'deeptest',
    slug: 'deeptest',
    displayName: 'DeepTest',
    shortDescription:
      'Puts a codebase through a security review and hands back findings, without the '
      + 'source ever leaving your side.',
    longDescription:
      'DeepTest reviews code the way a security engineer would — hunting the weaknesses '
      + 'that actually get exploited rather than listing every lint warning — and returns a '
      + 'report you can hand straight to whoever has to fix it.\n\n'
      + 'The review runs against your own checkout on a runner you control, so source, '
      + 'diffs, and raw findings stay yours and only the share-safe report comes back. Ask '
      + 'an agent for a review before a release and read the summary in the channel where '
      + 'the release is being planned.',
    websiteUrl: 'https://deeptest.live',
    primaryCategory: 'development',
    secondaryCategories: ['infrastructure'],
    tags: ['security', 'code review', 'vulnerabilities', 'testing'],
    aliases: [
      'security',
      'pentest',
      'scan',
      'penetration testing',
      'vulnerability scan',
      'security review',
      'deeptest',
      'appsec',
    ],
    trustLevel: 'nessie',
    featuredOrder: 3,
  },
  {
    // Created by `seed-connectors.ts` and owned by the `deep-crm` product row
    // (migration 20260929100000). Not featured: it is switched on by a team's
    // CRM choice in Clients, not installed from the store.
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003',
    name: 'deep-crm',
    productSlug: 'deep-crm',
    slug: 'deep-crm',
    displayName: 'DeepCRM',
    shortDescription:
      'Lets your agents work in your team\'s customer records — people, companies, deals '
      + 'and their history — as the person who asked.',
    longDescription:
      'DeepCRM is the customer record store a team chooses as its CRM in Clients. Once it '
      + 'is, agents can look people and companies up, log what happened, move deals along '
      + 'and keep lists tidy — always as the person they are working for, so they see and '
      + 'change exactly what that person could.\n\n'
      + 'Each agent holds only the tools chosen for it, one at a time or a whole group at '
      + 'once. Anything that deletes or reshapes records stays off until an owner turns it '
      + 'on, and a change that needs a second pair of eyes comes back to the conversation '
      + 'to be approved.',
    websiteUrl: 'https://deepcrm.live',
    primaryCategory: 'crm_sales',
    secondaryCategories: [],
    tags: ['crm', 'customers', 'contacts', 'companies', 'deals', 'pipeline'],
    aliases: [
      'crm',
      'customers',
      'contacts',
      'leads',
      'deals',
      'sales pipeline',
      'customer records',
      'deepcrm',
    ],
    trustLevel: 'nessie',
  },
  {
    // Created by `seed-connectors.ts`: Nessie's own Xero connector, an
    // ordinary connect-an-account app whose tools run inside Nessie. The
    // connection card names the provider by this display name.
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000004',
    name: 'xero',
    slug: 'xero',
    displayName: 'Xero',
    shortDescription:
      'Lets your agents read your Xero books, prepare draft supplier bills and attach receipts.',
    longDescription:
      'Connect Xero and an agent can read your organisation, chart of accounts, tax rates, contacts '
      + 'and bills, and prepare supplier bills as drafts with their receipts attached, so the books '
      + 'catch up without anyone retyping an invoice.\n\n'
      + 'The named draft tools create and update drafts for review. Other accounting work needs '
      + 'a capable connection or browser and the agreed working instructions; payments need your '
      + 'explicit consent. Each agent holds only the Xero tools it has been given.',
    websiteUrl: 'https://www.xero.com',
    primaryCategory: 'finance',
    secondaryCategories: [],
    tags: ['accounting', 'bookkeeping', 'bills', 'invoices', 'vat', 'receipts'],
    aliases: [
      'xero',
      'accounting',
      'bookkeeping',
      'bills',
      'supplier invoices',
      'accounts payable',
      'vat',
      'receipts',
    ],
    trustLevel: 'nessie',
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000001',
    name: 'context7',
    slug: 'context7',
    displayName: 'Context7',
    shortDescription:
      'Gives your agents the current documentation for the libraries you actually use, so '
      + 'the code they write matches the version you have installed.',
    longDescription:
      'Context7 answers the question every coding agent gets wrong from memory: what does '
      + 'this library look like today. It pulls current documentation and working examples '
      + 'for a named package, which is the difference between an agent writing the API that '
      + 'existed two years ago and the one in your lockfile.\n\n'
      + 'It asks for no account and no keys, so it is the fastest thing here to turn on.',
    repositoryUrl: 'https://github.com/upstash/context7',
    primaryCategory: 'development',
    secondaryCategories: ['ai_search'],
    tags: ['documentation', 'libraries', 'frameworks', 'code examples', 'api reference'],
    aliases: [
      'docs',
      'documentation',
      'library docs',
      'api docs',
      'code examples',
      'reference',
      'context7',
      'upstash',
    ],
    trustLevel: 'verified',
  },
  {
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000002',
    name: 'deep-agent-crawl',
    slug: 'deep-agent-crawl',
    displayName: 'deep.agent Crawl',
    shortDescription:
      'Lets your agents read whole pages and sites for themselves, instead of working from '
      + 'a search snippet.',
    longDescription:
      'deep.agent Crawl fetches and extracts real page content — a documentation site, a '
      + 'competitor\'s pricing page, a long article behind a click — and hands the text to '
      + 'an agent in a form it can reason over. Reach for it when a search result is not '
      + 'enough and the answer is three levels into a site.\n\n'
      + 'It runs on your own deep.agent deployment, so which sites get visited and what gets '
      + 'kept is your call rather than a vendor\'s.',
    websiteUrl: 'https://deep.agent',
    primaryCategory: 'ai_search',
    secondaryCategories: ['data_databases'],
    tags: ['web scraping', 'crawling', 'content extraction', 'scanning'],
    aliases: [
      'crawl',
      'crawler',
      'scrape',
      'scraping',
      'web scraping',
      'spider',
      'fetch pages',
      'deep agent',
    ],
    trustLevel: 'verified',
  },
]

/** A built-in app's listing, in the copy the operator's settings allow (`builtinAppCopy`). */
const builtinAppListing = (app: BuiltinAppListing, gates: BuiltinAppGates): AppListing => ({
  id: app.id, name: app.name, slug: app.slug, displayName: app.displayName,
  ...builtinAppCopy(app, gates), websiteUrl: app.websiteUrl,
  primaryCategory: app.primaryCategory, secondaryCategories: app.secondaryCategories,
  tags: app.tags, aliases: app.aliases, trustLevel: 'nessie', builtin: true,
})

/** An API app's listing, from the copy its definition carries (`@nessie/api-apps`). */
const apiAppListing = (definition: ApiAppDefinition): AppListing => {
  const [primaryCategory, ...secondaryCategories] = definition.categories
  if (!primaryCategory) throw new Error(`API app ${definition.slug} has no category`)
  return {
    id: definition.catalogId, name: definition.slug, slug: definition.slug, displayName: definition.name,
    shortDescription: definition.listing.shortDescription, longDescription: definition.listing.longDescription,
    websiteUrl: definition.website, documentationUrl: definition.documentation,
    primaryCategory, secondaryCategories, tags: [...definition.listing.tags],
    aliases: [...definition.listing.aliases], trustLevel: 'nessie',
  }
}

type CatalogEntryRef = { id: string; slug: string | null; ownedCatalogId?: string | null }

/**
 * The first-party migrations key their upsert on `(name, visibility='public')`
 * and only insert the fixed id when no public row of that name exists yet. On
 * an instance that had already published a connector under one of these names
 * the canonical row therefore carries a different id, and resolving by id
 * alone would miss it — and a Prisma `upsert` would then add a second row for
 * the same app. Falling back to the name is what keeps this seed to exactly
 * one row per app.
 *
 * The fallback is scoped to the rows those products actually own, because
 * `name` alone is not identity: `mcp_catalog_entries` is unique on name only
 * among *public* entries, and an organisation is free to publish its own
 * connector called `deep-water`. Stamping `trustLevel: 'nessie'`,
 * `moderationState: 'approved'`, Featured, and first-party marketing copy onto
 * that row would forge exactly the trust signal the badge exists to carry.
 * Two conditions close it: `organizationId: null` (an instance-global row,
 * which no tenant-scoped create can produce) and, for a first-party product,
 * the `IntegratedProduct` link that makes the row its own. A same-name row
 * that satisfies neither is reported missing, which is the truth — the
 * first-party listing has no row here to enrich.
 */
const resolveCatalogEntry = async (
  prisma: PrismaClient,
  listing: AppListing,
): Promise<CatalogEntryRef | null> => {
  const byId = await prisma.mcpCatalogEntry.findUnique({
    where: { id: listing.id },
    select: { id: true, slug: true, ownedCatalogId: true },
  })
  if (byId) {
    return byId
  }

  return prisma.mcpCatalogEntry.findFirst({
    where: {
      name: listing.name,
      visibility: 'public',
      organizationId: null,
      ...(listing.productSlug
        ? { integratedProducts: { some: { slug: listing.productSlug } } }
        : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, slug: true, ownedCatalogId: true },
  })
}

export const seedAppStoreListings = async (
  prisma: PrismaClient,
  gates: BuiltinAppGates = { slackPostingEnabled: false },
): Promise<{ enriched: number; missing: string[] }> => {
  let enriched = 0
  const missing: string[] = []
  const listings = [
    ...APP_LISTINGS,
    ...BUILTIN_APP_LISTINGS.map((app) => builtinAppListing(app, gates)),
    ...API_APP_DEFINITIONS.map(apiAppListing),
  ]

  for (const listing of listings) {
    const entry = await resolveCatalogEntry(prisma, listing)
    if (!entry) {
      missing.push(listing.name)
      continue
    }
    if (entry.ownedCatalogId) continue
    // A slug is unique across the catalogue. A built-in app takes its plain
    // name only when no other app holds it, and otherwise is addressed by id.
    const slugTaken = entry.slug === null && await prisma.mcpCatalogEntry.findFirst({
      where: { slug: listing.slug, id: { not: entry.id } }, select: { id: true },
    }) !== null

    await prisma.mcpCatalogEntry.update({
      where: { id: entry.id },
      data: {
        // `slug` is the immutable public identity behind `/admin/apps/:slug`: a link
        // already in somebody's hands has to keep resolving, so the seed fills
        // it only where the row has none. The store migration backfilled it
        // from `name` for everything that predates it; rows created afterwards
        // by `seed-connectors.ts` are what this actually names.
        ...(entry.slug === null && !slugTaken ? { slug: listing.slug } : {}),
        displayName: listing.displayName,
        shortDescription: listing.shortDescription,
        longDescription: listing.longDescription,
        websiteUrl: listing.websiteUrl ?? null,
        documentationUrl: listing.documentationUrl ?? null,
        repositoryUrl: listing.repositoryUrl ?? null,
        primaryCategory: listing.primaryCategory,
        // The primary is repeated in `categories` so membership is one
        // question with one answer: `categories` contains every category this
        // app belongs to, and `primaryCategory` only says which of them owns
        // its place in the default scroll.
        categories: [listing.primaryCategory, ...listing.secondaryCategories],
        tags: listing.tags,
        aliases: listing.aliases,
        trustLevel: listing.trustLevel,
        // Nessie's own apps carry the authorship the 20261013185000 curation
        // migration stamped on the rows that existed then; a row this seed
        // creates afterwards would otherwise read as an unverified public app.
        ...(listing.trustLevel === 'nessie' ? { contentOrigin: 'nessie' } : {}),
        moderationState: 'approved',
        appSource: 'nessie',
        // Every listed app is one a person connects an account to: an HTTP/SSE
        // endpoint, a first-party app (Xero, an API app) whose tools run
        // inside Nessie, or a built-in app, whose Connect opens its
        // connector's Integrations page. `package` has no rows yet.
        distribution: listing.builtin ? 'builtin' : 'remote',
        featured: listing.featuredOrder !== undefined,
        featuredOrder: listing.featuredOrder ?? null,
      },
    })
    enriched += 1
  }

  return { enriched, missing }
}
