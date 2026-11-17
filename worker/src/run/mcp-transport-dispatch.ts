import type { LedgerAttribution, LedgerIdentityService } from '@nessie/runtime'
import type { FirstPartySource } from '@nessie/mcp-manage'
import type { McpTransportConfig } from '@nessie/schemas'
import { addDeepWaterIdentityHeaders } from './deepwater-ledger-transport.js'
import { dispatchFirstPartyTool, type FirstPartyRunOptions } from './mcp-first-party.js'
import { dispatchTool } from './tool-dispatch.js'

/** The final authorized transport step; freshness, recovery and accounting stay in the toolset. */
export const dispatchAuthorizedMcpTransport = async (input: {
  transport: McpTransportConfig; toolName: string; args: Record<string, unknown>; toolCallId: string;
  deepWater: boolean; ledgerIdentity?: LedgerIdentityService | null; attribution: LedgerAttribution;
  firstParty?: FirstPartySource | null; secret: string | null; instanceTransportConfig: unknown;
  firstPartyOptions: FirstPartyRunOptions; dispatch?: typeof dispatchTool; signal?: AbortSignal;
  onDispatch?: () => void;
}) => {
  input.signal?.throwIfAborted()
  const transport = input.deepWater
    ? await addDeepWaterIdentityHeaders(input.transport, input.ledgerIdentity, input.attribution, input.toolCallId)
    : input.transport
  input.signal?.throwIfAborted()
  input.onDispatch?.()
  if (input.firstParty) return dispatchFirstPartyTool({ source: input.firstParty, toolName: input.toolName,
    args: input.args, secret: input.secret, instanceTransportConfig: input.instanceTransportConfig,
    options: input.firstPartyOptions })
  return (input.dispatch ?? dispatchTool)({ spec: { transport: 'mcp', connection: transport, toolName: input.toolName },
    args: input.args, secret: null, abort: input.signal })
}
