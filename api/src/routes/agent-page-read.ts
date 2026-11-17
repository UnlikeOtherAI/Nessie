import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { isAgentAccessibleToActor, resolveOriginalActorEntitlements } from '@nessie/runtime'
import { findEntitledAgentWithPreparedScope, prepareAgentEntitlementScope } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import type { ApiFailure } from '../lib/api.js'
import { readableMailboxForAgent } from '../services/agent-mailbox.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'

/** A known endpoint refusal, projected identically by the single and composite routes. */
export class AgentPageReadRefusal extends Error {
  constructor(readonly failure: ApiFailure) { super(failure.message) }
}

export const agentNotFound = (): never => {
  throw new AgentPageReadRefusal({ status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' })
}

/** These promises belong to one admitted request; no cross-request authority cache. */
export const createAgentPageRead = (deps: RouteDeps, actor: AuthorizedActionContext, agentId: string) => {
  const knowledge = createKnowledgeAccess(deps)
  let agentRead: ReturnType<typeof loadAgent> | undefined
  const loadAgent = () => deps.prisma.agent.findFirst({ where: {
    id: agentId, deletedAt: null,
    OR: [{ organizationId: actor.tenant.organizationId }, { organizationId: null, systemManaged: true }],
  } })
  const agentFacts = () => agentRead ??= loadAgent()
  const loadHome = () => deps.prisma.knowledgeSpace.findFirst({
    where: { deletedAt: null, organizationId: actor.tenant.organizationId, ownerAgentId: agentId },
    select: { id: true, name: true },
  })
  let homeRead: ReturnType<typeof loadHome> | undefined
  const documentHome = () => homeRead ??= loadHome()
  let spaceRead: ReturnType<typeof knowledge.provider.getSpace> | undefined
  const documentSpace = () => spaceRead ??= documentHome().then(home => home
    ? knowledge.provider.getSpace(actor.tenant.organizationId, home.id) : null)
  let liveRead: ReturnType<typeof resolveOriginalActorEntitlements> | undefined
  const live = () => liveRead ??= resolveOriginalActorEntitlements(deps.prisma, actor)
  let accessRead: Promise<boolean> | undefined
  const accessible = () => accessRead ??= live().then(current =>
    isAgentAccessibleToActor(deps.prisma, actor, agentId, current))
  const visibility = async () => {
    const current = await live()
    return {
    sourceActor: actor, organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    includeAllOrgChannels: current.kind === 'uoa' ? isAdminRole(current.organizationRole) : isAdminActor(actor),
    liveEntitlements: current,
    uoaMembershipVerified: current.kind === 'uoa',
    }
  }
  let prepared: ReturnType<typeof prepareAgentEntitlementScope> | undefined
  const scope = () => prepared ??= live().then(verified => prepareAgentEntitlementScope(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      sourceActor: actor, userId: actor.actor.actorId, includeUnbound: isAdminActor(actor), includeSystemManaged: true,
    }, verified))
  const record = async () => {
    const ready = await scope()
    const answer = ready && await findEntitledAgentWithPreparedScope(deps.prisma, agentId, ready)
    return answer || agentNotFound()
  }
  let mailboxRead: ReturnType<typeof readableMailboxForAgent> | undefined
  const mailbox = () => mailboxRead ??= live().then(liveEntitlements => readableMailboxForAgent(deps.prisma, {
    agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver, liveEntitlements,
    uoaReadScope: requestUoaReadOf(actor) }))
  let viewerRead: ReturnType<ReturnType<typeof createKnowledgeAccess>['buildViewer']> | undefined
  const knowledgeViewer = () => viewerRead ??= live().then(verified =>
    knowledge.buildViewer(actor, verified))
  return { actor, agentId, live, accessible, visibility, record, scope, mailbox, knowledgeViewer,
    agentFacts, documentHome, documentSpace }
}

export type AgentPageRead = ReturnType<typeof createAgentPageRead>
