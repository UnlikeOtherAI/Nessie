import { BrowserMcpAuthoritySchema, ExecutorBrowserTargetsSchema } from '@nessie/schemas'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/** A signed browser command acts only for the exact binding owner and conversation. */
export const assertExecutorBrowserAuthority = (input: {
  descriptor: unknown; operationKey: string; owner: { actorUserId: string; agentId: string }
  threadId?: string
}, payload: Record<string, unknown>): boolean => {
  const descriptor = input.descriptor as { browserTargets?: unknown } | null
  const facts = ExecutorBrowserTargetsSchema.safeParse(descriptor?.browserTargets ?? [])
  const args = payload.args as { server?: unknown } | undefined
  const browserCall = input.operationKey === 'mcp.call' && facts.success
    && facts.data.some(browser => browser.handle === args?.server)
  if (!browserCall) {
    if (payload.browserAuthority !== undefined) throw invalid()
    return false
  }
  const authority = BrowserMcpAuthoritySchema.safeParse(payload.browserAuthority)
  if (!authority.success || !input.threadId || authority.data.threadId !== input.threadId
    || authority.data.actorUserId !== input.owner.actorUserId
    || authority.data.agentId !== input.owner.agentId) throw invalid()
  return true
}
const invalid = () => new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
  'A browser command must carry its exact binding requester, agent and conversation.')
