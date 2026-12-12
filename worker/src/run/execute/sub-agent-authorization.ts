import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecutionAgentLoopInput } from './agent-loop-contract.js'
import { authorizeToolExecution } from './tool-authorization.js'

/** Nested calls keep the resolved tool ceiling but receive no live-person or identity grant. */
export const createSubAgentToolAuthorizer = (prisma: ExecutionDependencies['prisma'],
  actorContext: AuthorizedActionContext, context: RunContext,
  input: Pick<RunExecutionAgentLoopInput, 'allowedToolIds' | 'resolvedToolIds' | 'executorToolset'
    | 'mcpToolset' | 'toolPolicy' | 'deepWaterHandoffGuard'>, metaToolNames: readonly string[]) =>
  (mcpNames: ReadonlySet<string>) => (toolName: string, args: Record<string, unknown>) =>
    authorizeToolExecution(prisma, actorContext, context, toolName, args, 'sub-agent', {
      agentKind: context.agent.agentKind,
      allowedToolIds: input.allowedToolIds,
      // Identity and project-operator grants belong to the person's own
      // interactive turn, never a nested worker or history lookup.
      resolvedBuiltinToolIds: input.resolvedToolIds,
      unregisteredToolNames: new Set([...mcpNames, ...input.executorToolset.handledNames, ...metaToolNames]),
      externalContentToolNames: new Set(mcpNames),
      executorToolNames: input.executorToolset.handledNames,
      mcpEntries: input.mcpToolset.entries,
      maySuspendForApproval: false,
      parentAgentId: context.agent.parentAgentId,
      toolPolicy: input.toolPolicy,
    }, {
      deepWaterHandoffGuard: input.deepWaterHandoffGuard,
      // Nested recording remains owned by its caller; denials were silent.
      emitAudit: async () => undefined,
    })
