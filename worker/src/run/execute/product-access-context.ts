import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { authorizeToolCall } from '../tool-policy.js'
import { revokedBrowserOperations } from './browser-grant-gate.js'
import { hasNativeAppReach } from './native-app-reach.js'
import type { ProductAwarenessInput } from './product-awareness.js'
import type { RunExecutionAgentLoopInput } from './agent-loop-contract.js'
import type { RunContext } from './types.js'

export type RefreshProductAccess = (input: ProductAwarenessInput) => Promise<ProductAwarenessInput>

/** Refresh through dispatch's own evaluators; never expand a main or child's admitted catalogue. */
export const createProductAccessRefresh = (prisma: PrismaClient, context: RunContext,
  actorContext: AuthorizedActionContext, admission: Pick<RunExecutionAgentLoopInput,
  'allowedToolIds' | 'identityToolIds' | 'projectDelegatedToolIds' | 'projectOperatorToolIds' | 'liveRequester'>,
): RefreshProductAccess => async input => {
  const revoked = await revokedBrowserOperations(prisma, {
    agentId: context.agent.id,
    names: BUILTIN_TOOL_DEFINITIONS.filter(tool => input.catalog.hasOperation(tool.id)).map(tool => tool.id),
    allows: (name, policy) => authorizeToolCall(name, admission.allowedToolIds, BUILTIN_TOOL_DEFINITIONS,
      policy, context.agent.parentAgentId, context.agent.agentKind,
      { ...admission, systemManaged: context.agent.systemManaged === true, agentSystemSlug: context.agent.systemSlug }).allowed,
  })
  const catalog = { hasOperation: (name: string) => input.catalog.hasOperation(name) && !revoked.has(name) }
  return { ...input, catalog, nativeApps: await hasNativeAppReach(prisma, { context, actorContext, catalog }) }
}
