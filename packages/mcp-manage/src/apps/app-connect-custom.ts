import { discoverMcpEndpoint } from '../discovery.js'
import { libraryEntryToCatalogInput, type McpLibraryEntry } from '../library.js'
import type { McpCatalogEntryRow } from '../mcp-catalog.js'
import { createCatalogEntry } from '../mcp-catalog-create.js'
import { MCP_CATALOG_ERROR_CODES, McpCatalogError } from '../mcp-catalog-errors.js'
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

const MAX_APP_MACHINE_NAME_LENGTH = 64

const isDuplicateNameError = (error: unknown): boolean =>
  error instanceof McpCatalogError && error.code === MCP_CATALOG_ERROR_CODES.DUPLICATE_NAME

const machineNameForAttempt = (base: string, attempt: number): string => {
  if (attempt === 1) return base
  const suffix = `-${attempt}`
  const head = base.slice(0, Math.max(1, MAX_APP_MACHINE_NAME_LENGTH - suffix.length)).replace(/-+$/g, '')
  return `${head || 'app'}${suffix}`
}

const entryMatchesEndpoint = (entry: McpCatalogEntryRow, endpoint: string): boolean => {
  const config = entry.defaultTransportConfig as { url?: unknown } | null
  const url = typeof config?.url === 'string' ? config.url : null
  return Boolean(url && (normalizeEndpoint(url) ?? url) === endpoint)
}

const findCustomEntryByName = async (
  ctx: AppConnectContext,
  machineName: string,
): Promise<McpCatalogEntryRow | null> =>
  ctx.prisma.mcpCatalogEntry.findFirst({
    where: {
      name: machineName,
      organizationId: ctx.actorContext.tenant.organizationId,
      OR: [
        { ownerUserId: ctx.actorContext.actor.actorId },
        { visibility: 'public', status: 'published' },
      ],
    },
    orderBy: { createdAt: 'asc' },
  })

/**
 * One server is one app, even here: pasting the same address again under the
 * same name resolves to the app already added — by this person, or shared with
 * the organisation by a colleague — not a rival row beside it. A
 * same-name-different-server clash when the person chose a name explicitly is
 * a genuine collision; when the name came from the host, skip occupied suffixes
 * immediately and re-check on a concurrent write race so adding a second
 * endpoint on the same host never fails or duplicates a concurrent add.
 */
const createCustomCatalogEntry = async (
  ctx: AppConnectContext,
  input: {
    endpoint: string
    label: string
    machineName: string
    transport: 'http' | 'sse'
    authMethod: McpLibraryEntry['authMethod']
  },
): Promise<McpCatalogEntryRow> =>
  // `libraryEntryToCatalogInput` owns how an auth method becomes an auth
  // config — `api_key` gets its header, `oauth2` stays client-less so
  // endpoints and a client are discovered at connect time. A custom server is
  // that same mapping applied to a discovery proposal instead of a library row.
  // Published, matching `POST /api/v1/integrations/mcp/library/import`, so an app added here
  // and one imported from the Library tab are the same kind of row — and, as
  // publishing shares it, the whole organisation sees it on `/admin/apps`.
  createCatalogEntry(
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
  for (let attempt = 1; ; attempt += 1) {
    const label = attempt === 1 ? baseLabel : `${baseLabel} (${attempt})`
    const machineName = machineNameForAttempt(baseMachineName, attempt)
    const existing = await findCustomEntryByName(ctx, machineName)
    if (existing) {
      if (entryMatchesEndpoint(existing, endpoint)) return { app: existing }
      if (!explicitName && attempt < maxAttempts) continue
    }
    try {
      const entry = await createCustomCatalogEntry(ctx, {
        endpoint,
        label,
        machineName,
        transport: proposal.transport,
        authMethod: proposal.authMethod,
      })
      return { app: entry }
    } catch (error) {
      if (isDuplicateNameError(error)) {
        const raced = await findCustomEntryByName(ctx, machineName)
        if (raced && entryMatchesEndpoint(raced, endpoint)) return { app: raced }
        if (attempt < maxAttempts) continue
      }
      throw error
    }
  }
}
