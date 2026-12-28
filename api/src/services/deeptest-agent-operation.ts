import type { CodeReviewsAgentAnswer, CodeReviewsAgentOperation, CommsContactAgentRequest } from '@nessie/schemas'

import type { RouteDeps } from '../routes/types.js'
import { prepareClientsManagementActor } from './comms/clients-management-authority.js'
import { deepTestServiceDeps } from './deeptest-deps.js'
import { runCodeReviewOperation } from './deeptest-operations.js'

/**
 * An agent's code-review tool, as the live person who asked. The admission is the one the Clients
 * management tools use: the person's own assistant chat, or an agent that was granted the tool.
 */
export const createCodeReviewsAgentOperation = (deps: RouteDeps) =>
  async (request: CommsContactAgentRequest, { call }: CodeReviewsAgentOperation): Promise<unknown> => {
    const actor = await prepareClientsManagementActor(deps, request, call.tool)
    const { action, ...input } = call.input
    const result = await runCodeReviewOperation({
      actor,
      requestId: request.toolCallId ?? request.runId,
      service: deepTestServiceDeps({ ...deps, realtime: deps.realtimeHub }, actor),
    }, action, input)
    const projectId = 'projectId' in input ? input.projectId : null
    const open = projectId && await deps.prisma.project.findFirst({
      where: { id: projectId, organizationId: actor.tenant.organizationId, isSecurityProject: false },
      select: { id: true },
    })
    return { result, projectId: open ? open.id : null } satisfies CodeReviewsAgentAnswer
  }
