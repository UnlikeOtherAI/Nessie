import { inspectDesignerWorkSystems } from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { requireConsumedSources } from './tool-message-basis.js'

const DiscoveryInputSchema = z.object({ projectId: z.string().uuid().optional() }).strict()

/** Read-only discovery; configuration remains owned by its ordinary authorized tools. */
export const runAgentDesignDiscoverTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const options = DiscoveryInputSchema.parse(input)
  if (context.run.interactive !== true || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Work-system discovery needs the requesting person’s live turn.')
  }
  const member = await resolveActingMember(context)
  if (member.userId !== context.actorContext.actor.actorId) {
    throw new Error('Work systems must be inspected for the person making this request.')
  }
  const sink = requireConsumedSources(context)
  // Even zero connections or a filtered ticket count is private information
  // about this person's reach, not an organisation-wide project fact.
  sink.add({ scopeId: member.userId, scopeType: 'user' })
  const inspection = await inspectDesignerWorkSystems(context.prisma, {
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
    uoaIdentity: member.actorContext.actionContext.uoaIdentity,
  }, options)
  return {
    toolName: 'agent_design_discover',
    inputSummary: options.projectId ? `projectId=${options.projectId}` : 'visible work systems',
    outputPreview: JSON.stringify({
      inspectedAt: new Date().toISOString(),
      ...inspection,
      interpretation: 'Read-only configuration snapshot, not live remote verification or permission to make changes. '
        + 'An empty list is not proof that an external account or system does not exist. '
        + 'Check truncation flags and inspect the relevant project explicitly. '
        + 'Choose direct use, import or synchronization with the person; do not equate native adapter support '
        + 'with an installed general-purpose connector. Verify app tools, browser access and event delivery separately.',
    }),
  }
}
