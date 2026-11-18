import { loadConfig } from '@nessie/config'
import { SubAgentTemplateKeySchema } from '@nessie/schemas'
import { addSubAgentTemplate, ledgerAgentModelCatalogRequestHeaders } from '@nessie/team-admin'
import { z } from 'zod'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { requireConsumedSources } from './tool-message-basis.js'
import { formatAgentMarkdownLink } from './tool-output.js'

const Hire = z.object({
  template: SubAgentTemplateKeySchema,
  purpose: z.string().trim().min(1).max(1000).optional(),
}).strict()
const DesignerHire = Hire.extend({ coordinatorAgentId: z.string().uuid() })

/**
 * Both tools call the function the Sub-agents tab's button calls, as the
 * person the run acts for, so each takes exactly what that press takes
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents").
 */
const hire = async (
  context: BuiltinToolRuntimeContext,
  coordinatorAgentId: string,
  args: z.infer<typeof Hire>,
) => {
  const member = await resolveActingMember(context)
  const model = loadConfig().model
  const added = await addSubAgentTemplate(context.prisma, {
    avatarGeneration: {
      config: model,
      ledgerIdentity: context.ledgerIdentity,
      onFailure: (error) => console.warn('[worker.agent-avatar] sub-agent portrait generation failed',
        error instanceof Error ? error.message : 'unknown error'),
    },
    files: fileServiceFor(context.prisma),
    knowledge: createWorkerKnowledgeProvider(context),
    models: {
      config: model,
      ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
      requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({
        actorContext: member.actorContext, ledgerIdentity: context.ledgerIdentity,
      }),
    },
  }, member.actorContext, coordinatorAgentId, args.template, args.purpose ? { purpose: args.purpose } : {})
  // The result names an agent, as a roster read does.
  requireConsumedSources(context).add({ scopeId: added.agentId, scopeType: 'agent' })
  const level = added.graph.nodes.find((node) => node.agentId === added.agentId)?.modelTier
  return {
    described: `${formatAgentMarkdownLink({ id: added.agentId, name: added.name })}`
      + `${level ? ` (level=${level})` : ''}`,
    ...added,
  }
}

/** The Agent Designer's: any coordinator the person may edit. */
export const runAgentSpecialistsHireTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { coordinatorAgentId, ...args } = DesignerHire.parse(input)
  const added = await hire(context, coordinatorAgentId, args)
  return {
    inputSummary: `coordinator=${coordinatorAgentId} template=${args.template}`,
    outputPreview: [
      added.created
        ? `Created ${added.described} and made it available to the coordinator.`
        : `The coordinator already has ${added.described}; it is available.`,
      `revision=${added.graph.revision}`,
    ].join('\n'),
    toolName: 'agent_specialists_hire',
  }
}

/** An ordinary agent's own: only itself, on a live person's turn. */
export const runAgentSpecialistHireTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = Hire.parse(input)
  const added = await hire(context, context.agentId, args)
  return {
    inputSummary: `template=${args.template}`,
    outputPreview: [
      added.created
        ? `Added ${added.described} to your roster.`
        : `${added.described} is already on your roster.`,
      `agentId=${added.agentId} for agent_specialist_delegate.`,
      `Your roster: [Sub-agents](/admin/agents/${context.agentId}?tab=sub-agents)`,
    ].join('\n'),
    toolName: 'agent_specialist_hire',
  }
}
