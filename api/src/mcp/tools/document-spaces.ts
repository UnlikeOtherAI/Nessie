import { canWriteSpace } from '@nessie/knowledge'
import { z } from 'zod'
import { CreateKnowledgeSpaceBodySchema } from '../../contracts/knowledge-base.js'
import { createKnowledgeSpace, KnowledgeSpaceProjectError } from '../../services/knowledge-space-creation.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

const spaceInput = CreateKnowledgeSpaceBodySchema.pick({ name: true, description: true }).extend({
  projectId: z.string().uuid(),
}).strict()

export const spaceCreateTool: McpToolDefinition = {
  name: 'nessie_space_create', title: 'Create a team document space', effect: 'write',
  description: 'Create a Knowledge space visible to the selected team. Pass an accessible project ID from '
    + 'nessie_project_list. Use the returned space ID to create documents or saved replies.',
  inputSchema: spaceInput.shape,
  run: async (context, input) => {
    requireScope(context.scopes, 'documents_write')
    const { actorContext: actor, knowledge, prisma } = context
    if (!knowledge) return { code: 'KNOWLEDGE_UNAVAILABLE', error: 'Knowledge is unavailable.' }
    if (!actor.tenant.teamId) return { code: 'TEAM_REQUIRED', error: 'Choose a team to create a Knowledge space.' }
    const decision = await context.checkPolicy(prisma, actor, 'knowledge_space', 'create')
    if (!decision.allowed) return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${decision.reasonCode}` }
    const body = spaceInput.parse(input)
    const viewer = await knowledge.buildViewer(actor)
    try {
      const space = await createKnowledgeSpace(prisma, knowledge.provider, actor, viewer, body.projectId,
        { ...body, visibility: 'team' })
      return { space: { ...space, canWrite: canWriteSpace(space, viewer) } }
    } catch (error) {
      if (error instanceof KnowledgeSpaceProjectError) return { code: error.code, error: error.message }
      throw error
    }
  },
}
