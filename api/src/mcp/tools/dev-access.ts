import { ExecutorError, FolderSyncError } from '@nessie/executor-manage'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { T3SessionDeps } from '../../services/dev-t3-local-session.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const unavailable = { code: 'T3_SESSIONS_UNAVAILABLE', error: 'Dev is unavailable in this team.' }

export type Call = { deps: T3SessionDeps; actor: AuthorizedActionContext }

/** Changes check the person's access again at that moment, as the organize tools do. */
async function admit(context: McpToolContext, fresh: boolean): Promise<Call | null> {
  const { prisma, encryptionKeyRing, taskVisibilityFor, personDisplays, humanAuthority, actorContext } = context
  if (!taskVisibilityFor || !personDisplays) return null
  if (actorContext.actor.actorType !== 'user' || !actorContext.tenant.teamId) return null
  const deps = { prisma, encryptionKeyRing, taskVisibilityFor, personDisplays }
  const prepared = humanAuthority
    ? await prepareActorHumanAuthority(humanAuthority, actorContext, { fresh }) : undefined
  if (prepared ? !prepared.actorContext : actorContext.actionContext.uoaIdentity) return null
  return { deps, actor: prepared?.actorContext ?? actorContext }
}

async function execute(run: Run, context: McpToolContext, input: Record<string, unknown>, fresh: boolean) {
  const call = await admit(context, fresh)
  if (!call) return unavailable
  try {
    return await run(call, input, context)
  } catch (error) {
    if (error instanceof ExecutorError || error instanceof FolderSyncError)
      return { code: error.code, error: error.message }
    throw error
  }
}

type Run = (call: Call, input: Record<string, unknown>, context: McpToolContext) => Promise<unknown>

export const read = (tool: Omit<McpToolDefinition, 'effect' | 'requiredScope' | 'run'>,
  run: Run): McpToolDefinition => ({
  ...tool, effect: 'read', requiredScope: 'coding_sessions_read',
  run: async (context, input) => {
    requireScope(context.scopes, 'coding_sessions_read')
    return execute(run, context, input, false)
  },
})
export const change = (tool: Omit<McpToolDefinition, 'effect' | 'requiredScope' | 'run'>,
  run: Run, effect: 'write' | 'delete' = 'write'): McpToolDefinition => ({
  ...tool, effect, requiredScope: 'coding_sessions_execute',
  run: async (context, input) => {
    requireScope(context.scopes, 'coding_sessions_execute')
    return execute(run, context, input, true)
  },
})
