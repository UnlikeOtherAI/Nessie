import { McpAuthError, type McpToolDescriptor } from '@nessie/mcp-client'
import {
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
 */

/** Where a first-party tool's class is kept on its `ToolRegistryEntry.metadata`. */
export const FIRST_PARTY_TOOL_METADATA_KEY = 'firstParty'

export type FirstPartyToolClass = { provider: McpFirstPartyProvider; effect: FirstPartyToolEffect }
export type FirstPartyAttachmentLoader = XeroAttachmentLoader
export type FirstPartyHttpOptions = XeroHttpOptions

/** The provider of a catalogue entry whose default transport is first-party, or null. */
export const firstPartyProviderOf = (defaultTransportConfig: unknown): McpFirstPartyProvider | null => {
  const parsed = McpFirstPartyTransportConfigSchema.safeParse(defaultTransportConfig)
  return parsed.success ? parsed.data.provider : null
}

type ProviderTools = {
  descriptors: () => McpToolDescriptor[]
  call: (toolName: string, args: unknown, connection: FirstPartyCall) => Promise<FirstPartyToolResult>
}

export type FirstPartyToolResult = { success: boolean; output: string }

/** One call's connection: the credential resolved exactly as for any connector, and the organisation. */
export type FirstPartyCall = {
  accessToken: string
  tenant: FirstPartyTenant | null
  loadAttachment?: FirstPartyAttachmentLoader
  http?: FirstPartyHttpOptions
}

const PROVIDERS: Readonly<Record<McpFirstPartyProvider, ProviderTools>> = {
  xero: {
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

/** The provider's manifest, as the descriptors a probe would have returned. */
export const firstPartyToolDescriptors = (provider: McpFirstPartyProvider): McpToolDescriptor[] =>
  PROVIDERS[provider].descriptors()

/** A manifest tool's class. A first-party tool without a valid one is a defect, so it throws. */
export const firstPartyToolClass = (
  provider: McpFirstPartyProvider,
  descriptor: McpToolDescriptor,
): FirstPartyToolClass => {
  const effect = FirstPartyToolEffectSchema.safeParse(descriptor.meta?.[FIRST_PARTY_TOOL_EFFECT_META_KEY])
  if (!effect.success) throw new Error(`FIRST_PARTY_TOOL_UNCLASSIFIED: ${provider}/${descriptor.name}`)
  return { provider, effect: effect.data }
}

/** The class a projection stored on a registry row, or null for any other row. */
export const firstPartyToolClassFromMetadata = (metadata: unknown): FirstPartyToolClass | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const stored = (metadata as Record<string, unknown>)[FIRST_PARTY_TOOL_METADATA_KEY]
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const provider = McpFirstPartyProviderSchema.safeParse((stored as Record<string, unknown>).provider)
  const effect = FirstPartyToolEffectSchema.safeParse((stored as Record<string, unknown>).effect)
  return provider.success && effect.success ? { provider: provider.data, effect: effect.data } : null
}

/**
 * Every first-party tool needs an explicit per-agent grant, however its
 * connection was made: installing an app is not letting an agent use it, and
 * these tools read the books and write drafts.
 */
const classifyFirstPartyTools = (provider: McpFirstPartyProvider): McpToolProjectionClassifier =>
  (descriptor) => ({
    requiresExplicitGrant: true,
    metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: firstPartyToolClass(provider, descriptor) },
  })

/** Project the provider's manifest through the registry projection every connector uses. */
export const projectFirstPartyTools = (
  tx: Parameters<typeof projectMcpToolDescriptors>[0],
  input: {
    organizationId: string
    instance: Parameters<typeof projectMcpToolDescriptors>[1]['instance']
    provider: McpFirstPartyProvider
  },
): Promise<void> => projectMcpToolDescriptors(tx, {
  organizationId: input.organizationId,
  instance: input.instance,
  descriptors: firstPartyToolDescriptors(input.provider),
  classify: classifyFirstPartyTools(input.provider),
})

/**
 * Run one first-party tool in-process. The provider rejecting the
 * connection's token is rethrown as `McpAuthError` with status 401 — the one
 * failure `isRejectedMcpCredential` reads as a rejected credential — so the
 * toolset's recovery pauses dependent routines and offers the reconnect card
 * exactly as for a remote connector.
 */
export const callFirstPartyTool = async (
  provider: McpFirstPartyProvider,
  toolName: string,
  args: unknown,
  connection: FirstPartyCall,
): Promise<FirstPartyToolResult> => {
  try {
    return await PROVIDERS[provider].call(toolName, args, connection)
  } catch (error) {
    if (isXeroAuthError(error)) throw new McpAuthError(error.message, { cause: error, statusCode: 401 })
    throw error
  }
}

/** The tool a probe calls: the cheapest read that proves the token and the organisation. */
const PROBE_TOOL: Readonly<Record<McpFirstPartyProvider, string>> = { xero: 'organisation_get' }

/**
 * A first-party connection's probe: resolve its credential as any probe does,
 * then call the provider's organisation read. On success the "discovered"
 * tools are the manifest.
 */
export const probeFirstPartyConnection = async (input: {
  provider: McpFirstPartyProvider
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
  if (!tenant) return failed('No organisation is chosen for this connection yet.')
  try {
    const result = await callFirstPartyTool(input.provider, PROBE_TOOL[input.provider], {}, {
      accessToken,
      tenant,
      ...(input.http ? { http: input.http } : {}),
    })
    if (!result.success) return failed(result.output)
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }
  const descriptors = firstPartyToolDescriptors(input.provider)
  return { ok: true, latencyMs: Date.now() - startedAt, toolCount: descriptors.length, descriptors }
}
