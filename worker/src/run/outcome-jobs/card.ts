import { z } from 'zod'
import { AgentCardDiagramSchema, AgentCardSpecSchema, OutcomeJobSetupProposalSchema } from '@nessie/schemas'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

type Proposal = z.infer<typeof OutcomeJobSetupProposalSchema>
type ProfileNames = ReadonlyMap<string, string>
const builtinNames = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool.label]))
const profileName = (id: string | undefined, profiles: ProfileNames, fallback: string): string => {
  if (!id) return fallback
  const label = profiles.get(id)
  if (!label) throw new Error('A selected model profile is no longer available; revise the proposal.')
  return label
}
const toolNames = (ids: string[]): string => ids.map((id) => builtinNames.get(id) ?? id).join(', ') || 'none'
const endpointName = (id: string | undefined, key: string | undefined,
  names: ReadonlyMap<string, string>): string => names.get(id ?? key ?? '') ?? 'Unresolved agent'

const proposalLines = (proposal: Proposal, names: ReadonlyMap<string, string>, profiles: ProfileNames): string[] => [
  `Audience: ${proposal.scope.audience.kind}${proposal.scope.audience.kind === 'project'
    ? ` (${proposal.scope.audience.projectId})` : ''}`,
  `Destination: ${proposal.scope.destination
    ? `${proposal.scope.destination.kind} ${proposal.scope.destination.ref}` : 'this conversation'}`,
  `Deliverables: ${proposal.deliverables.join('; ') || 'none specified'}`,
  `Resources: ${proposal.scope.resourceRefs.join('; ') || 'none specified'}`,
  `Permitted actions: ${proposal.scope.allowedActions.join('; ') || 'none specified'}`,
  `Budget: ${proposal.budget.maxCostCents === undefined ? '' : `$${(proposal.budget.maxCostCents / 100).toFixed(2)} USD; `}`
    + `${proposal.budget.maxTokens === undefined ? '' : `${proposal.budget.maxTokens} tokens; `}`
    + `${proposal.budget.maxToolCalls === undefined ? '' : `${proposal.budget.maxToolCalls} tool calls`}`,
  `Cost estimate: ${proposal.estimate
    ? `${proposal.estimate.amountCents / 100} ${proposal.estimate.currency} per ${proposal.estimate.unit}; `
      + `${proposal.estimate.source}, as of ${proposal.estimate.asOf}` : 'unavailable; budget still applies'}`,
  ...proposal.proposedAgents.map((agent) => `New agent ${agent.key}: ${agent.name}; role ${agent.role}; `
    + `profile ${profileName(agent.routingProfileId, profiles, 'installation default')}; `
    + `tools ${toolNames(agent.toolIds)}; `
    + `instructions: ${agent.instructions}`),
  ...proposal.members.map((member) => `Assignment: ${endpointName(member.coordinatorAgentId,
    member.proposedCoordinatorKey, names)} → ${endpointName(member.specialistAgentId,
    member.proposedAgentKey, names)}; ${member.purpose}; ${member.lifetime}; `
    + `profile ${profileName(member.routingProfileId, profiles, 'agent default')}`),
]

const proposalDiagram = (proposal: Proposal, names: ReadonlyMap<string, string>,
  profiles: ProfileNames, leadAgentId: string) => {
  if (proposal.diagram) return AgentCardDiagramSchema.parse(proposal.diagram)
  const nodes = [{ id: 'lead', label: names.get(leadAgentId) ?? 'Job lead', kind: 'agent',
    status: 'ready', detail: 'Accountable for this outcome and final review.' }]
  const idByEndpoint = new Map<string, string>([[leadAgentId, 'lead']])
  for (const agent of proposal.proposedAgents) {
    const id = `proposed_${nodes.length}`
    idByEndpoint.set(agent.key, id)
    nodes.push({ id, label: agent.name, kind: 'agent', status: 'needs_setup',
      detail: `${agent.role}; profile ${profileName(agent.routingProfileId, profiles, 'default')}; `
        + `tools ${toolNames(agent.toolIds)}` })
  }
  for (const member of proposal.members) {
    const agentId = member.specialistAgentId
    if (agentId && !idByEndpoint.has(agentId)) {
      const id = `existing_${nodes.length}`
      idByEndpoint.set(agentId, id)
      nodes.push({ id, label: names.get(agentId) ?? 'Existing specialist', kind: 'agent',
        status: 'unverified', detail: 'Existing agent; live access is checked before assignment.' })
    }
  }
  if (nodes.length > 24) throw new Error('The proposed team is too large for one review diagram.')
  const edges = proposal.members.map((member) => ({
    from: idByEndpoint.get(member.coordinatorAgentId ?? member.proposedCoordinatorKey ?? '') ?? 'lead',
    to: idByEndpoint.get(member.specialistAgentId ?? member.proposedAgentKey ?? '') ?? 'lead',
    kind: 'delegation', label: member.purpose.slice(0, 120), status: 'needs_setup',
    detail: `${member.lifetime} assignment; ${member.purpose.slice(0, 500)}`,
  }))
  return AgentCardDiagramSchema.parse({ type: 'diagram', nodes, edges })
}

export const proposalCard = (proposal: Proposal, title: string,
  names: ReadonlyMap<string, string>, profiles: ProfileNames, leadAgentId: string) => {
  const allNames = new Map(names)
  for (const agent of proposal.proposedAgents) allNames.set(agent.key, agent.name)
  const text = proposalLines(proposal, allNames, profiles).join('\n\n')
  const chunks: string[] = []
  for (let at = 0; at < text.length; at += 1900) chunks.push(text.slice(at, at + 1900))
  if (chunks.length > 11) throw new Error('The setup is too long for one review card; shorten its instructions and scope.')
  return AgentCardSpecSchema.parse({
    schemaVersion: 1, title: `Approve setup: ${title}`.slice(0, 120),
    message: 'Review this team, action scope and budget once. Accept starts authorized setup and execution; '
      + 'Edit or decline returns your choice to the lead.',
    blocks: [proposalDiagram(proposal, allNames, profiles, leadAgentId),
      ...chunks.map((markdown) => ({ type: 'text', markdown }))],
    actions: [
      { key: 'accept', label: 'Accept', style: 'primary', submits: true },
      { key: 'edit', label: 'Edit', style: 'secondary', submits: true },
      { key: 'decline', label: 'Decline', style: 'danger', submits: true },
    ],
  })
}
