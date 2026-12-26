import { loadConfig } from '@nessie/config'
import {
  AddCustomSubAgentBodySchema, SubAgentTemplateKeySchema, type AuthorizedActionContext, type SubAgentTemplateAdded,
} from '@nessie/schemas'
import {
  addCustomSubAgent, addSubAgentTemplate, ledgerAgentModelCatalogRequestHeaders, readMemberSupervision,
  upsertAgentSpecialist, type SubAgentTemplateDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { requireConsumedSources } from './tool-message-basis.js'
import { formatAgentMarkdownLink } from './tool-output.js'

const ReadyMade = z.object({
  template: SubAgentTemplateKeySchema,
  purpose: z.string().trim().min(1).max(1000).optional(),
}).strict()
const DesignerHire = ReadyMade.extend({ coordinatorAgentId: z.string().uuid() })
const Existing = z.object({
  agentId: z.string().uuid(),
  purpose: z.string().trim().min(1).max(1000),
}).strict()
/** A ready-made one by its template, an agent that already exists, or one made for a job no template covers. */
const OwnHire = z.union([ReadyMade, Existing, AddCustomSubAgentBodySchema])

/**
 * Both tools call the functions behind the Sub-agents tab, as the person the
 * run acts for, so each takes exactly what that person's own press takes
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents").
 */
const hire = async (
  context: BuiltinToolRuntimeContext,
  add: (deps: SubAgentTemplateDeps, actor: AuthorizedActionContext) => Promise<SubAgentTemplateAdded>,
) => {
  const member = await resolveActingMember(context)
  if (await readMemberSupervision(context.prisma, {
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  })) {
    throw new Error("This is for the team's admins. Ask one of them to do it.")
  }
  const model = loadConfig().model
  const added = await add({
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
  }, member.actorContext)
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
  const { coordinatorAgentId, purpose, template } = DesignerHire.parse(input)
  const added = await hire(context, (deps, actor) =>
    addSubAgentTemplate(context.prisma, deps, actor, coordinatorAgentId, template, purpose ? { purpose } : {}))
  return {
    inputSummary: `coordinator=${coordinatorAgentId} template=${template}`,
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
  const args = OwnHire.parse(input)
  const added = await hire(context, async (deps, actor) => {
    if ('template' in args) {
      return addSubAgentTemplate(context.prisma, deps, actor, context.agentId, args.template,
        args.purpose ? { purpose: args.purpose } : {})
    }
    if (!('agentId' in args)) return addCustomSubAgent(context.prisma, deps, actor, context.agentId, args)
    // An agent that already exists keeps its own team; the relationship writer checks both edits and cycles.
    const graph = await upsertAgentSpecialist(context.prisma, actor, context.agentId, args.agentId,
      { enabled: true, purpose: args.purpose })
    const name = graph.nodes.find((node) => node.agentId === args.agentId)?.name ?? 'the agent'
    return { agentId: args.agentId, created: false, graph, name }
  })
  const summary = 'template' in args ? `template=${args.template}`
    : 'agentId' in args ? `agentId=${args.agentId}` : `name="${args.name}"`
  const already = !added.created && !('agentId' in args)
  return {
    inputSummary: summary,
    outputPreview: [
      already ? `${added.described} is already on your roster.` : `Added ${added.described} to your roster.`,
      `agentId=${added.agentId} for agent_specialist_delegate.`,
      `Your roster: [Sub-agents](/admin/agents/${context.agentId}?tab=sub-agents)`,
    ].join('\n'),
    toolName: 'agent_specialist_hire',
  }
}
