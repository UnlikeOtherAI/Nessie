import { readDeepCrmTools, withInstanceMcpConnection, type DeepCrmToolsRead } from '@nessie/mcp-manage'
import type { McpTransportConfig } from '@nessie/schemas'

import { DEEP_CRM_CALL_TIMEOUT_MS } from '../run/deepcrm-transport.js'

/**
 * What the six-hourly sweep reads from DeepCRM as the team's sync identity
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md → "When Nessie picks
 * up a change"): `tools/list` with its build etag and, only when that etag
 * moved, the guides — read by `readDeepCrmTools` in `@nessie/mcp-manage`, the
 * one reading the API's sync shares, over one connection signed by the sweep.
 */

export type DeepCrmProbeResult = DeepCrmToolsRead

export type DeepCrmProbe = (input: {
  transport: McpTransportConfig
  knownEtag: string | null
}) => Promise<DeepCrmProbeResult>

export const probeDeepCrmTools: DeepCrmProbe = ({ transport, knownEtag }) =>
  withInstanceMcpConnection({ transport }, (manager, connectionId) => readDeepCrmTools(manager, connectionId, {
    knownEtag,
    listTimeoutMs: DEEP_CRM_CALL_TIMEOUT_MS,
    guideTimeoutMs: DEEP_CRM_CALL_TIMEOUT_MS,
  }))
