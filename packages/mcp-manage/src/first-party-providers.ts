export { analyticsToolPermitted } from './providers/google-analytics.js'
export { stripeKeyMode } from './providers/stripe.js'
export { analyticsCredential } from './providers/google-analytics-consent.js'
import { McpAuthError, type McpToolDescriptor } from '@nessie/mcp-client'
import { ApiAppDefinitionSchema, type ApiAppDefinition } from '@nessie/api-apps'
import {
  connectorAccountSlug,
  CONNECTOR_ACCOUNT_IDS,
  FIRST_PARTY_TOOL_EFFECT_META_KEY,
  FirstPartyToolEffectSchema,
  McpFirstPartyProviderSchema,
  McpFirstPartyTransportConfigSchema,
  type FirstPartyToolEffect,
  type McpFirstPartyProvider,
} from '@nessie/schemas'
import {
  callXeroTool,
  isXeroAuthError,
  XERO_TOOL_DESCRIPTORS,
  type XeroAttachmentLoader,
  type XeroHttpOptions,
} from '@nessie/xero-connect'

import type { McpProbeResult } from './mcp-instance-probe.js'
import { ZodError } from 'zod'
import { callOdooTool, ODOO_TOOL_DESCRIPTORS } from './providers/odoo.js'
import { callGoogleAnalyticsTool, GOOGLE_ANALYTICS_TOOL_DESCRIPTORS } from './providers/google-analytics.js'
import { shopifyAdminOperations } from './providers/shopify-admin.js'
import { stripeOperations } from './providers/stripe.js'
import { FirstPartyAuthError } from './providers/first-party-http.js'
import { apiAppToolDescriptors, callApiAppTool } from './providers/api-app.js'
import { projectMcpToolDescriptors, type McpToolProjectionClassifier } from './mcp-tool-registry-projection.js'
import type { SecretResolver } from './secret-resolver.js'
import { readFirstPartyTenant, type FirstPartyTenant } from './first-party-tenant.js'

/**
 * First-party connectors: catalogue apps whose tools are Nessie's own code
 * (`McpFirstPartyTransportConfig`, docs/standards/mcp-connectors.md →
 * "First-party connectors"). Nothing here dials a connector: tools come from
 * the provider's manifest, are projected like any probed connector's, and a
 * call runs the provider's handler in-process with the connection's resolved
 * credential and organisation.
 *
 * A connector is first-party when its catalogue entry's default transport is
 * the `first_party` arm — only Nessie's seed writes that, because
 * `assertUserAuthoredMcpTransportSafe` refuses it from everyone else.
 *
 * The `api` provider serves any reviewed API app definition
 * (docs/standards/api-apps.md). The definition itself travels on the
 * catalogue row's transport (`app`), written only by the deploy-time manifest
 * sync from the reviewed files in `@nessie/nessie-apps`, so a request reads it
 * from the row it already loaded and never from those files. A source is the
 * provider plus, for `api`, the definition's slug and the definition.
 */

/** Where a first-party tool's class is kept on its `ToolRegistryEntry.metadata`. */
export const FIRST_PARTY_TOOL_METADATA_KEY = 'firstParty'

/** Which first-party code serves a catalogue entry. */
export type FirstPartySource =
  | { provider: Exclude<McpFirstPartyProvider, 'api'>; definition?: never; app?: never }
  | { provider: 'api'; definition: string; app: ApiAppDefinition }
/** A tool's class as a registry row stores it: the provider, an API app's slug and the effect, never the definition. */
export type FirstPartyToolClass =
  | { provider: Exclude<McpFirstPartyProvider, 'api'>; definition?: never; effect: FirstPartyToolEffect }
  | { provider: 'api'; definition: string; effect: FirstPartyToolEffect }
export type FirstPartyAttachmentLoader = XeroAttachmentLoader
export type FirstPartyHttpOptions = XeroHttpOptions

const DEFINITION_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/

/**
 * The source of a catalogue entry whose default transport is first-party, or
 * null. An `api` transport must carry its slug and a definition of that slug
 * that parses; no other provider carries either.
 */
export const firstPartySourceOf = (defaultTransportConfig: unknown): FirstPartySource | null => {
  const parsed = McpFirstPartyTransportConfigSchema.safeParse(defaultTransportConfig)
  if (!parsed.success) return null
  const { provider, definition, app } = parsed.data
  if (provider !== 'api') return definition === undefined && app === undefined ? { provider } : null
  if (definition === undefined) return null
  const reviewed = ApiAppDefinitionSchema.safeParse(app)
  return reviewed.success && reviewed.data.slug === definition ? { provider, definition, app: reviewed.data } : null
}

/** The provider of a catalogue entry whose default transport is first-party, or null. */
export const firstPartyProviderOf = (defaultTransportConfig: unknown): McpFirstPartyProvider | null =>
  firstPartySourceOf(defaultTransportConfig)?.provider ?? null

/** Whether a stored class or source names the same first-party code: the provider and, for `api`, the slug. */
export const sameFirstPartySource = (
  left: Pick<FirstPartyToolClass, 'provider' | 'definition'>,
  right: Pick<FirstPartySource, 'provider' | 'definition'>,
): boolean => left.provider === right.provider && left.definition === right.definition

type ProviderTools = {
  descriptors: () => McpToolDescriptor[]
  call: (toolName: string, args: unknown, connection: FirstPartyCall) => Promise<FirstPartyToolResult>
  /** The cheapest read that proves the token (and, for Xero, the organisation). */
  probe: { tool: string; args: Record<string, unknown> }
}

export type FirstPartyToolResult = { success: boolean; output: string; authStatusCode?: 403 }

/** One call's connection: the credential resolved exactly as for any connector, and the organisation. */
export type FirstPartyCall = {
  accessToken: string
  tenant: FirstPartyTenant | null
  loadAttachment?: FirstPartyAttachmentLoader
  http?: FirstPartyHttpOptions
}

const PROVIDERS: Readonly<Record<Exclude<McpFirstPartyProvider, 'api'>, ProviderTools>> = {
  'shopify-admin': {
    descriptors: () => shopifyAdminOperations.map(op => op.descriptor),
    call: async (name, args, connection) =>
      shopifyAdminOperations.find(op => op.descriptor.name === name)?.call(args, connection)
      ?? { success: false, output: 'Unknown Shopify Admin tool.' },
    probe: { tool: 'store_access', args: {} },
  },
  'stripe': {
    descriptors: () => stripeOperations.map(op => op.descriptor),
    call: async (name, args, connection) =>
      stripeOperations.find(op => op.descriptor.name === name)?.call(args, connection)
      ?? { success: false, output: 'Unknown Stripe tool.' },
    probe: { tool: 'account_get', args: {} },
  },
  odoo: { descriptors: () => ODOO_TOOL_DESCRIPTORS, call: callOdooTool, probe: { tool: 'connection_info', args: {} } },
  'google-analytics': { descriptors: () => GOOGLE_ANALYTICS_TOOL_DESCRIPTORS, call: callGoogleAnalyticsTool,
    probe: { tool: 'accounts_list', args: {} } },
  xero: {
    probe: { tool: 'organisation_get', args: {} },
    descriptors: () => XERO_TOOL_DESCRIPTORS.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
      meta: tool._meta,
    })),
    call: (toolName, args, connection) => callXeroTool(toolName, args, {
      accessToken: connection.accessToken,
      tenantId: connection.tenant?.id ?? null,
      ...(connection.loadAttachment ? { loadAttachment: connection.loadAttachment } : {}),
      ...(connection.http ? { http: connection.http } : {}),
    }),
  },
}

/** One API app definition, served as a provider. */
const apiAppProvider = (definition: ApiAppDefinition): ProviderTools => ({
  descriptors: () => apiAppToolDescriptors(definition),
  call: (toolName, args, connection) => callApiAppTool(definition, toolName, args, connection),
  probe: { tool: definition.check.operation, args: definition.check.arguments },
})

const providerFor = (source: FirstPartySource): ProviderTools =>
  source.provider === 'api' ? apiAppProvider(source.app) : PROVIDERS[source.provider]

const basicTools: Readonly<Record<keyof typeof CONNECTOR_ACCOUNT_IDS, ReadonlySet<string>>> = {
  fermentea: new Set(['search', 'list_items', 'get_item', 'get_website_page', 'read_document']),
  odoo: new Set(['models_list', 'fields_get', 'records_search', 'records_read', 'records_count', 'records_create', 'records_update']),
  'google-analytics': new Set(['accounts_list', 'metadata_get', 'report_run', 'realtime_report_run', 'property_get', 'key_event_create']),
  'stripe': new Set(['account_get', 'customers_list', 'customers_get', 'customers_create', 'invoices_list', 'invoices_get',
    'invoices_create', 'invoiceitems_create', 'invoices_finalize', 'payment_intents_list', 'refunds_create']),
}

export const connectorToolInMode = (catalogId: string | undefined, full: boolean, name: string): boolean => {
  const slug = connectorAccountSlug(catalogId)
  return full || !slug || basicTools[slug].has(name)
}

const sourceLabel = (source: FirstPartySource): string =>
  source.provider === 'api' ? `api:${source.definition}` : source.provider

/** The provider's manifest, as the descriptors a probe would have returned. */
export const firstPartyToolDescriptors = (source: FirstPartySource): McpToolDescriptor[] =>
  providerFor(source).descriptors()

/**
 * A manifest tool's class. A first-party tool without a valid one is a
 * defect, so it throws; Xero also refuses committed writes.
 */
export const firstPartyToolClass = (
  source: FirstPartySource,
  descriptor: McpToolDescriptor,
): FirstPartyToolClass => {
  const effect = FirstPartyToolEffectSchema.safeParse(descriptor.meta?.[FIRST_PARTY_TOOL_EFFECT_META_KEY])
  if (!effect.success || (effect.data === 'write' && source.provider === 'xero')) {
    throw new Error(`FIRST_PARTY_TOOL_UNCLASSIFIED: ${sourceLabel(source)}/${descriptor.name}`)
  }
  return source.provider === 'api'
    ? { provider: 'api', definition: source.definition, effect: effect.data }
    : { provider: source.provider, effect: effect.data }
}

const effectsBySource = new Map<string, ReadonlyMap<string, FirstPartyToolClass['effect']>>()

/** A registry row can advertise only the effect declared by the shipped provider. */
export function firstPartyOperationEffect(source: FirstPartySource, name: string) {
  const key = sourceLabel(source)
  let effects = effectsBySource.get(key)
  if (!effects) {
    effects = new Map(firstPartyToolDescriptors(source)
      .map(tool => [tool.name, firstPartyToolClass(source, tool).effect]))
    effectsBySource.set(key, effects)
  }
  return effects.get(name)
}

/** The class a projection stored on a registry row, or null for any other row (or a refused class). */
export const firstPartyToolClassFromMetadata = (metadata: unknown): FirstPartyToolClass | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const stored = (metadata as Record<string, unknown>)[FIRST_PARTY_TOOL_METADATA_KEY]
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const fields = stored as Record<string, unknown>
  const provider = McpFirstPartyProviderSchema.safeParse(fields.provider)
  const effect = FirstPartyToolEffectSchema.safeParse(fields.effect)
  if (!provider.success || !effect.success) return null
  if (provider.data !== 'api') {
    return fields.definition === undefined && (provider.data !== 'xero' || effect.data !== 'write') ? { provider: provider.data, effect: effect.data } : null
  }
  return typeof fields.definition === 'string' && DEFINITION_SLUG.test(fields.definition)
    ? { provider: 'api', definition: fields.definition, effect: effect.data } : null
}

/**
 * Shared first-party tools need an explicit per-agent descriptor grant.
 * The common exposure policy still permits a personal connection only in
 * its owner's requested runs, unless that agent has an explicit denial.
 */
const classifyFirstPartyTools = (source: FirstPartySource): McpToolProjectionClassifier =>
  (descriptor) => ({
    requiresExplicitGrant: true,
    metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: firstPartyToolClass(source, descriptor) },
  })

/** Project the provider's manifest through the registry projection every connector uses. */
export const projectFirstPartyTools = (
  tx: Parameters<typeof projectMcpToolDescriptors>[0],
  input: {
    organizationId: string
    instance: Parameters<typeof projectMcpToolDescriptors>[1]['instance']
    source: FirstPartySource
  },
): Promise<void> => projectMcpToolDescriptors(tx, {
  organizationId: input.organizationId,
  instance: input.instance,
  descriptors: firstPartyToolDescriptors(input.source),
  classify: classifyFirstPartyTools(input.source),
})

/**
 * Run one first-party tool in-process. The provider rejecting the
 * connection's token is rethrown as `McpAuthError` with status 401 — the one
 * failure `isRejectedMcpCredential` reads as a rejected credential — so the
 * toolset's recovery pauses dependent routines and offers the reconnect card
 * exactly as for a remote connector.
 */
export const callFirstPartyTool = async (
  source: FirstPartySource,
  toolName: string,
  args: unknown,
  connection: FirstPartyCall,
): Promise<FirstPartyToolResult> => {
  try {
    return await providerFor(source).call(toolName, args, connection)
  } catch (error) {
    if (isXeroAuthError(error) || error instanceof FirstPartyAuthError) {
      throw new McpAuthError(error.message, { cause: error, statusCode: 401 })
    }
    if (error instanceof ZodError) return { success: false, output: 'Invalid input. Use only the fields and values listed in this tool schema.' }
    throw error
  }
}

/**
 * A first-party connection's probe: resolve its credential as any probe does,
 * then call the provider's organisation read. On success the "discovered"
 * tools are the manifest.
 */
export const probeFirstPartyConnection = async (input: {
  source: FirstPartySource
  instance: { credentialRef: string | null; transportConfig: unknown }
  secretResolver: SecretResolver
  http?: FirstPartyHttpOptions
}): Promise<McpProbeResult> => {
  const startedAt = Date.now()
  const failed = (error: string): McpProbeResult => ({ ok: false, error, latencyMs: Date.now() - startedAt })
  const accessToken = input.instance.credentialRef
    ? await input.secretResolver.resolve(input.instance.credentialRef)
    : null
  if (!accessToken) return failed('This connection has no current sign-in.')
  const tenant = readFirstPartyTenant(input.instance.transportConfig)
  if (input.source.provider === 'xero' && !tenant) return failed('No organisation is chosen for this connection yet.')
  const { probe } = providerFor(input.source)
  try {
    const result = await callFirstPartyTool(input.source, probe.tool, probe.args, {
      accessToken,
      tenant,
      ...(input.http ? { http: input.http } : {}),
    })
    if (!result.success) return {
      ...failed(result.output), ...(result.authStatusCode ? { authStatusCode: result.authStatusCode } : {}),
    }
  } catch (error) {
    return { ...failed(error instanceof Error ? error.message : String(error)),
      ...(error instanceof McpAuthError && (error.statusCode === 401 || error.statusCode === 403)
        ? { authStatusCode: error.statusCode } : {}),
    }
  }
  const descriptors = firstPartyToolDescriptors(input.source)
  return { ok: true, latencyMs: Date.now() - startedAt, toolCount: descriptors.length, descriptors }
}
