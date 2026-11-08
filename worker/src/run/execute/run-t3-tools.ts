import { createT3CodingSessionToolGateway, readCodingSessionActorGrantStatus } from '@nessie/executor-manage'
import { boundCodingSessionTools } from '@nessie/executor-manage/coding-session-tools'
import { codingSessionCatalogOperations, executeCodingSessionCatalogTool } from '../coding-session-tool-catalog.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RunCatalogInput } from '../tool-catalog-adapter.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { AgenticToolResult } from '../tools.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { buildToolActorContext } from './policy.js'

export type RunT3Tools = {
  catalog: NonNullable<RunCatalogInput['codingSessions']>
  names: ReadonlySet<string>
  dispatch(actor: AuthorizedActionContext, name: string, args: unknown,
    signal?: AbortSignal): Promise<AgenticToolResult>
}

/** Run-owned composition over the real broker; neither the actor nor grants are process-global. */
export async function attachRunT3Tools(deps: ExecutionDependencies, context: RunContext,
  sourceActor: AuthorizedActionContext, toolset: ExecutorToolset): Promise<ExecutorToolset> {
  const config = deps.personalInferenceConfig
  const configuredOrigin = config?.api.publicUrl
    ?? (config?.mode === 'local' ? `http://localhost:${config.api.port}` : undefined)
  if (!configuredOrigin || !deps.humanAuthorityAdmission || !deps.executorCommandEncryptionSecret
    || !sourceActor.tenant.teamId) return toolset
  const gateway = createT3CodingSessionToolGateway({ prisma: deps.prisma,
    humanAuthority: deps.humanAuthorityAdmission, encryptionKeyRing: deps.executorCommandEncryptionSecret,
    publicOrigin: new URL(configuredOrigin).origin })
  const implementations = boundCodingSessionTools(gateway)
  const readGrants = async (actorFor: (name: string) => AuthorizedActionContext) => {
    const grantedToolIds = new Set<string>()
    const grantedScopes = new Set<string>()
    await deps.prisma.$transaction(async tx => {
      for (const { operation, scopes } of implementations) {
        for (const scope of scopes) {
          if (await readCodingSessionActorGrantStatus(tx, actorFor(operation.name), {
            scope, method: operation.method, ...(operation.command ? { command: operation.command } : {}),
          })) {
            grantedToolIds.add(operation.name)
            grantedScopes.add(scope)
          }
        }
      }
    })
    return { grantedToolIds, grantedScopes }
  }
  const grants = await readGrants(name => buildToolActorContext(sourceActor, context, name))
  const catalog = { gateway, ...grants }
  const names = new Set(codingSessionCatalogOperations(gateway, grants.grantedToolIds, grants.grantedScopes)
    .map(operation => operation.descriptor.toolName))
  if (!names.size) return toolset
  const t3Tools: RunT3Tools = {
    catalog, names,
    async dispatch(actor, name, args, signal) {
      signal?.throwIfAborted()
      if (!names.has(name) || actor.actionContext.agentId !== context.agent.id
        || actor.tenant.organizationId !== sourceActor.tenant.organizationId
        || actor.tenant.teamId !== sourceActor.tenant.teamId) return {
        inputSummary: 'Coding session operation', output: 'CODING_SESSION_TOOL_NOT_GRANTED', success: false,
      }
      // These are discovery/early-denial snapshots only. The actual broker
      // consumes the same persisted predicate under locks on every dispatch/pull.
      const current = await readGrants(() => actor)
      const result = await executeCodingSessionCatalogTool({ gateway, actor, name, args, ...current, signal })
      if (result.success) {
        const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
        if (userId) context.consumedSources.add({ scopeType: 'user', scopeId: userId })
      }
      return result
    },
  }
  return { ...toolset, t3Tools, handledNames: new Set([...toolset.handledNames, ...names]),
    timeoutMsFor: name => names.has(name) ? 30_000 : toolset.timeoutMsFor(name),
    // Ordinary execution carries the authorized actor through createExecutorToolExecution.
    // A caller bypassing that entry point cannot dispatch with the setup actor.
    dispatch: (name, args, callId, options) => names.has(name)
      ? Promise.resolve({ inputSummary: 'Coding session operation',
        output: 'CODING_SESSION_ACTUAL_ACTOR_REQUIRED', success: false })
      : toolset.dispatch(name, args, callId, options) }
}
