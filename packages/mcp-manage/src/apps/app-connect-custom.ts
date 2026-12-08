import { discoverMcpEndpoint } from '../discovery.js'
import { libraryEntryToCatalogInput, type McpLibraryEntry } from '../library.js'
import type { McpCatalogEntryRow } from '../mcp-catalog.js'
import { createCatalogEntry } from '../mcp-catalog-create.js'
import { normalizeEndpoint } from '../registry/registry-mapper.js'

import {
  APP_CONNECT_ERROR_CODES,
  AppConnectError,
  type AppConnectContext,
} from './app-connect.js'
import { toAppSlug } from './app-slug.js'

/**
 * "Add a custom app" — the `/admin/apps` page's own doorway for a server that is not
 * in the catalogue yet. Discovery records its requirements, but it deliberately
 * stops before creating an account: the Apps review dialog owns that explicit
 * confirmation.
 *
 * Spec: `docs/plans/2026-08-29-apps-catalogue/ux-design-detail-and-connect.md`
 * §5. Its own module because authoring a catalogue row from a pasted address
 * is a different responsibility from connecting an app that already has one.
 *
 * Every hard part is already built: `discoverMcpEndpoint` probes the candidate
 * paths over both remote transports behind the SSRF guard and reports what the
 * server wants, and `createCatalogEntry` applies the admin endpoint lock and
 * refuses stdio. The review dialog invokes the shared connect flow afterwards.
 */

export type AddCustomAppInput = {
  url: string
  name?: string
}

export type AddCustomAppResult = {
  app: McpCatalogEntryRow
}

/**
 * A label a person will recognise, from what they gave us: their own words
 * first, the server's host otherwise. The host is the only thing an
 * unauthenticated endpoint reliably tells us about itself.
 */
const customAppLabel = (endpoint: string, name?: string): string => {
  const given = name?.trim()
  if (given) return given
  try {
    return new URL(endpoint).hostname
  } catch {
    return endpoint
  }
}

const isDuplicateNameError = (error: unknown): boolean =>
  typeof error === 'object'
  && error !== null
  && 'code' in error
  && (error as { code?: unknown }).code === 'MCP_CATALOG_ENTRY_DUPLICATE_NAME'

/**
 * One server is one app, even here: pasting the same address again under the
 * same name resolves to the app already added — by this person, or shared with
 * the organisation by a colleague — not a rival row beside it. A
 * same-name-different-server clash when the person chose a name explicitly is
 * a genuine collision; when the name came from the host, suffix it so adding a
 * second endpoint on the same host never fails.
 */
const resolveCustomCatalogEntry = async (
  ctx: AppConnectContext,
  input: {
    endpoint: string
    label: string
    machineName: string
    transport: 'http' | 'sse'
    authMethod: McpLibraryEntry['authMethod']
  },
): Promise<McpCatalogEntryRow> => {
  const existing = await ctx.prisma.mcpCatalogEntry.findFirst({
    where: {
      name: input.machineName,
      organizationId: ctx.actorContext.tenant.organizationId,
      OR: [
        { ownerUserId: ctx.actorContext.actor.actorId },
        { visibility: 'public', status: 'published' },
      ],
    },
    orderBy: { createdAt: 'asc' },
  })
  if (existing) {
    const config = existing.defaultTransportConfig as { url?: unknown } | null
    const url = typeof config?.url === 'string' ? config.url : null
    if (url && (normalizeEndpoint(url) ?? url) === input.endpoint) return existing
  }

  // `libraryEntryToCatalogInput` owns how an auth method becomes an auth
  // config — `api_key` gets its header, `oauth2` stays client-less so
  // endpoints and a client are discovered at connect time. A custom server is
  // that same mapping applied to a discovery proposal instead of a library row.
  // Published, matching `POST /api/mcp/library/import`, so an app added here
  // and one imported from the Library tab are the same kind of row — and, as
  // publishing shares it, the whole organisation sees it on `/admin/apps`.
  return createCatalogEntry(
    ctx.prisma,
    ctx.actorContext,
    libraryEntryToCatalogInput({
      source: 'registry',
      key: input.endpoint,
      name: input.machineName,
      label: input.label,
      description: '',
      vendor: null,
      sourceUrl: null,
      url: input.endpoint,
      transport: input.transport,
      authMethod: input.authMethod,
      authHint: null,
    }),
    { publish: true, appSource: 'custom' },
  )
}

export const addCustomApp = async (
  ctx: AppConnectContext,
  input: AddCustomAppInput,
): Promise<AddCustomAppResult> => {
  const discovered = await discoverMcpEndpoint(input.url)
  const proposal = discovered.proposal
  if (!discovered.ok || !proposal) {
    throw new AppConnectError(
      APP_CONNECT_ERROR_CODES.SERVER_INVALID,
      "That address doesn't look like an app server.",
    )
  }

  // Canonical on the way in, exactly as registry ingestion persists it, so an
  // admin lock recorded on `https://api.example.com/mcp` still catches
  // `https://API.Example.com:443/mcp` pasted by hand.
  const endpoint = normalizeEndpoint(proposal.url) ?? proposal.url
  const explicitName = Boolean(input.name?.trim())
  const baseLabel = customAppLabel(endpoint, input.name)
  const baseMachineName = toAppSlug(baseLabel) ?? toAppSlug(endpoint)
  if (!baseMachineName) {
    throw new AppConnectError(
      APP_CONNECT_ERROR_CODES.SERVER_INVALID,
      'Give this app a name we can address it by.',
    )
  }

  const maxAttempts = explicitName ? 1 : 20
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const label = attempt === 1 ? baseLabel : `${baseLabel} (${attempt})`
    const machineName = attempt === 1 ? baseMachineName : `${baseMachineName}-${attempt}`
    try {
      const entry = await resolveCustomCatalogEntry(ctx, {
        endpoint,
        label,
        machineName,
        transport: proposal.transport,
        authMethod: proposal.authMethod,
      })
      return { app: entry }
    } catch (error) {
      if (attempt < maxAttempts && isDuplicateNameError(error)) continue
      throw error
    }
  }
  throw new AppConnectError(APP_CONNECT_ERROR_CODES.SERVER_INVALID, 'Give this app a name we can address it by.')
}
