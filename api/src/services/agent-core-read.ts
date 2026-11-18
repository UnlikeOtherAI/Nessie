import { canReadSpace, readCanonicalAgentCore } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { createKnowledgeAccess } from '../routes/knowledge-base-access.js'
import type { RouteDeps } from '../routes/types.js'

/**
 * An agent's instructions and personality as the person asking may read them:
 * its canonical core documents, each admitted by the reader's own access to
 * the space and version that hold it. `'denied'` when one may not be read;
 * null when the agent has none yet. Cloning an agent and the MCP
 * `nessie_agent_get` tool both read through this.
 */
export const readAgentCoreForPerson = async (
  deps: Pick<RouteDeps, 'fileService' | 'prisma'>,
  coreKnowledge: Pick<ReturnType<typeof createKnowledgeAccess>, 'buildViewer' | 'canReadVersion' | 'provider'>,
  actorContext: AuthorizedActionContext,
  agentId: string,
): Promise<Awaited<ReturnType<typeof readCanonicalAgentCore>> | 'denied'> => {
  const viewer = await coreKnowledge.buildViewer(actorContext)
  const denied = new Error('Agent core document read denied')
  try {
    return await readCanonicalAgentCore(deps.prisma, deps.fileService, {
      agentId,
      authorize: async (document) => {
        const space = await coreKnowledge.provider.getSpace(
          actorContext.tenant.organizationId,
          document.spaceId,
        )
        if (!space
          || !canReadSpace(space, viewer)
          || !coreKnowledge.canReadVersion(viewer, document)) {
          throw denied
        }
      },
      organizationId: actorContext.tenant.organizationId,
    })
  } catch (error) {
    if (error === denied) return 'denied'
    throw error
  }
}
