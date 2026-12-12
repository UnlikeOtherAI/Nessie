import {
  callFirstPartyTool,
  firstPartySourceOf,
  firstPartyOperationEffect,
  firstPartyToolClassFromMetadata,
  readFirstPartyTenant,
  sameFirstPartySource,
  type FirstPartyAttachmentLoader,
  type FirstPartyHttpOptions,
  type FirstPartySource,
} from '@nessie/mcp-manage'
import { McpFirstPartyTransportConfigSchema, type FirstPartyToolEffect } from '@nessie/schemas'

import { extractOriginalToolName, type RegistryRow } from './mcp-registry-row.js'
import type { ToolDispatchResult } from './tool-dispatch.js'

/**
 * In-process dispatch for first-party connectors (docs/standards/xero.md).
 * `buildMcpToolset` admits their rows exactly as any connector's — exposure,
 * grant fingerprint, credential chain — and swaps only the last step: instead
 * of `dispatchTool` dialling a server, the provider's handler runs here with
 * the resolved credential and the connection's organisation. Usage, the
 * fresh-grant recheck and rejected-credential recovery stay the toolset's.
 */

/** What run setup gives a run's first-party tools. */
export type FirstPartyRunOptions = {
  /** `bill_attach`'s file reader, as the person the run acts for (`first-party-attachments.ts`). */
  loadAttachment?: FirstPartyAttachmentLoader
  /** Test seam beneath the provider's one sender. */
  http?: FirstPartyHttpOptions
}

export type FirstPartyRowAdmission =
  | { kind: 'remote' }
  | { kind: 'first_party'; source: FirstPartySource; effect: FirstPartyToolEffect }
  /** A first-party entry's row without its stored class: never exposed, never dialled. */
  | { kind: 'malformed' }

/**
 * How a row is dispatched, decided by its catalogue entry's transport (only
 * Nessie's seed writes the first-party arm) and confirmed by the class the
 * projection stored on the row.
 */
export const admitFirstPartyRow = (row: RegistryRow): FirstPartyRowAdmission => {
  const transport = row.mcpInstance?.catalogEntry.defaultTransportConfig
  const source = firstPartySourceOf(transport)
  // A first-party arm no shipped code serves (an unknown API app definition) is never dialled.
  if (!source) {
    return McpFirstPartyTransportConfigSchema.safeParse(transport).success ? { kind: 'malformed' } : { kind: 'remote' }
  }
  const stored = firstPartyToolClassFromMetadata(row.metadata)
  const tool = extractOriginalToolName(row)
  return tool && stored && sameFirstPartySource(stored, source)
    && firstPartyOperationEffect(source, tool) === stored.effect
    ? { kind: 'first_party', source, effect: stored.effect } : { kind: 'malformed' }
}

/**
 * Run one first-party tool. A provider rejecting the token surfaces as
 * `McpAuthError` 401 from `callFirstPartyTool`, which the toolset's recovery
 * reads as a rejected credential.
 */
export const dispatchFirstPartyTool = async (input: {
  source: FirstPartySource
  toolName: string
  args: unknown
  secret: string | null
  instanceTransportConfig: unknown
  options: FirstPartyRunOptions
}): Promise<ToolDispatchResult> => {
  if (!input.secret) {
    return { success: false, output: 'This connected operation needs a current credential.', raw: null }
  }
  const result = await callFirstPartyTool(input.source, input.toolName, input.args, {
    accessToken: input.secret,
    tenant: readFirstPartyTenant(input.instanceTransportConfig),
    ...(input.options.loadAttachment ? { loadAttachment: input.options.loadAttachment } : {}),
    ...(input.options.http ? { http: input.options.http } : {}),
  })
  return { success: result.success, output: result.output, raw: null }
}
