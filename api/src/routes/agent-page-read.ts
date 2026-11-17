import { readAgentPageActivityFacts, type AgentPageActivityFacts } from '../services/agent-page-activity-facts.js'
import type { AgentPageSourceMailbox } from '../services/agent-page-run-source-sql.js'
import { readAgentPageAccountFacts } from '../services/agent-page-account-facts.js'
import { readAgentTriggerHolder } from './trigger-reads.js'
import { readAgentPageDocumentFacts } from '@nessie/knowledge'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveOriginalActorEntitlements, readPreparedActorHumanEntitlements, readKnowledgeUserFacts,
  resolveDisclosureViewer, readDisclosureGrantAbsence, type AgentEditReadFacts } from '@nessie/runtime'
import { readAgentPageEntity, mapEntitledAgentRecords, prepareAgentEntitlementScope } from '@nessie/team-admin'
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

type KnowledgeViewerRead = ReturnType<ReturnType<typeof createKnowledgeAccess>['buildViewer']>

/** These promises belong to one admitted request; no cross-request authority cache. */
export const createAgentPageRead = (deps: RouteDeps, actor: AuthorizedActionContext, agentId: string) => {
  const knowledge = createKnowledgeAccess(deps)
  let agentRead: ReturnType<typeof loadAgent> | undefined
  const loadAgent = async () => {
    const prepared = await scope()
    return prepared ? readAgentPageEntity(deps.prisma, actor, agentId, prepared, await live()) : null
  }
  const agentFacts = () => agentRead ??= loadAgent()
  let documentRead: ReturnType<typeof readAgentPageDocumentFacts> | undefined
  const documentFacts = () => documentRead ??= readAgentPageDocumentFacts(deps.prisma, {
    agentId, organizationId: actor.tenant.organizationId,
  })
  const documentHome = () => documentFacts().then(({ space }) => space ? { id: space.id, name: space.name } : null)
  const documentSpace = () => documentFacts().then(({ space }) => space)
  const coreSourceFacts = () => documentFacts().then(({ sourceFacts }) => sourceFacts)
  const readCoreMarkdown = async (id: string, organizationId: string) => {
    const facts = await documentFacts()
    const metadata = facts.attachments.find(row => row.id === id) ?? null
    const opened = deps.fileService.openPreparedStream
      ? await deps.fileService.openPreparedStream(metadata, organizationId)
      : await deps.fileService.openStream(id, organizationId)
    return opened?.stream ?? null
  }
  let liveRead: ReturnType<typeof resolveOriginalActorEntitlements> | undefined
  const live = () => liveRead ??= Promise.resolve(readPreparedActorHumanEntitlements(actor))
    .then(verified => verified ?? resolveOriginalActorEntitlements(deps.prisma, actor))
  let accessRead: Promise<boolean> | undefined
  const accessible = () => accessRead ??= agentFacts().then(agent => agent?.accessible ?? false)
  const visibility = async () => {
    const current = await live()
    return {
    preparedGrantAbsence: grantAbsence,
    preparedMailboxAuthority: async (source: AgentPageSourceMailbox) => {
      const facts = await knowledgeFacts()
      return { mailbox: source.mailbox, agent: { ...source.agent,
        mailboxInTeam: source.mailboxInTeam, userVisible: source.userVisible },
        teamMember: facts?.teamIds.includes(selectedTeamIdOf(actor.tenant)) ?? false,
        authority: { agentId: source.agent.id, organizationId: actor.tenant.organizationId,
          userId: actor.actor.actorId, teamId: selectedTeamIdOf(actor.tenant),
          uoaMembershipVerified: current.kind === 'uoa', accessible: source.accessible,
          localMembership: facts?.localActive ? { role: facts.localRole, deactivatedAt: null } : null } }
    },
    preparedViewer: async (basis?: readonly { scopeType: string; scopeId: string }[]) => {
      if (!basis?.length) {
        return (await knowledgeViewer()).disclosureViewer ?? { kind: 'denied' as const }
      }
      return resolveDisclosureViewer(deps.prisma, actor.tenant.organizationId, actor.actor.actorId, {
        liveEntitlements: await live(), teamId: actor.tenant.teamId ?? null,
        userReadFacts: await knowledgeFacts() ?? undefined,
        requiredScopes: basis,
      })
    },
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
  let activityRead: ReturnType<typeof readAgentPageActivityFacts> | undefined
  const activityFacts = (): Promise<AgentPageActivityFacts> => activityRead ??= (async () => {
    const ready = await scope()
    if (!ready) return agentNotFound()
    return readAgentPageActivityFacts(deps.prisma, agentId, ready, await visibility())
  })()
  let grantAbsenceRead: ReturnType<typeof readDisclosureGrantAbsence> | undefined
  const grantAbsence = (): ReturnType<typeof readDisclosureGrantAbsence> => grantAbsenceRead ??= activityFacts()
    .then(activity => {
    const subjects = [
      ...(activity.message ? [{ agentId: activity.message.agentId, channelId: activity.message.thread.channelId,
        messageId: activity.message.id }] : []),
      ...(activity.run ? [{ agentId: activity.run.agentId, channelId: activity.run.thread.channelId,
        messageId: null }] : []),
      ...activity.children.flatMap(child => child.source ? [{ agentId: child.source.agentId,
        channelId: child.source.thread.channelId, messageId: null },
        ...(child.source.triggerMessage ? [{ agentId: child.source.agentId, channelId: child.source.thread.channelId,
          messageId: child.source.triggerMessage.id }] : [])] : []),
    ]
    return readDisclosureGrantAbsence(deps.prisma, actor.tenant.organizationId, subjects)
  })
  const record = async () => {
    const ready = await scope()
    const agent = await agentFacts()
    const activity = agent ? await activityFacts() : null
    const answer = ready && agent && activity && (await mapEntitledAgentRecords(deps.prisma, [agent], ready, {
      activityFacts: new Map([[agentId, { messages: activity.recordMessage ? [activity.recordMessage] : [],
        runs: activity.recordRun ? [activity.recordRun] : [] }]]),
    }))[0]
    return answer || agentNotFound()
  }
  let accountRead: ReturnType<typeof readAgentPageAccountFacts> | undefined
  const accountFacts = () => accountRead ??= (async () => {
    const agent = await agentFacts()
    if (!agent) return agentNotFound()
    const facts = agent?.systemManaged && agent.agentKind === 'personal_assistant' ? await knowledgeFacts() : null
    const standing = isAdminActor(actor) && agent
      ? await readAgentTriggerHolder(deps, actor, agentId, await live(), {
      agentId, organizationId: actor.tenant.organizationId, accessible: await accessible(),
      personalAssistant: agent.systemManaged && agent.agentKind === 'personal_assistant',
      ...(facts && actor.tenant.teamId ? { own: {
        agentId, organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, teamId: actor.tenant.teamId,
        personalAssistant: true, eligible: agent.triggerAuthorVisible, localActive: facts.localActive === true,
        teamExists: facts.teamExists === true, joined: facts.teamIds.includes(actor.tenant.teamId),
      } } : {}),
    }) : null
    return readAgentPageAccountFacts(deps.prisma, actor, agent, await visibility(),
      standing && 'holder' in standing ? standing.holder : null)
  })()
  const attentionFacts = () => accountFacts().then(facts => facts.attention)
  const fundingFacts = () => accountFacts().then(facts => facts.funding)
  const mailboxFacts = () => accountFacts().then(facts => facts.mailbox)
  let mailboxRead: ReturnType<typeof readableMailboxForAgent> | undefined
  const mailbox = () => mailboxRead ??= (async () => {
    const [agent, authority, facts, knowledge] = await Promise.all([
      agentFacts(), editReadFacts(), mailboxFacts(), knowledgeFacts(),
    ])
    if (!agent) return null
    return readableMailboxForAgent(deps.prisma, {
      agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? null,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    }, { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver, liveEntitlements: await live(),
      uoaReadScope: requestUoaReadOf(actor), prepared: facts,
      preparedRead: { agent, authority, teamMember: knowledge?.teamIds.includes(actor.tenant.teamId ?? '') ?? false } })
  })()
  let knowledgeFactsRead: ReturnType<typeof readKnowledgeUserFacts> | undefined
  const knowledgeFacts = (): ReturnType<typeof readKnowledgeUserFacts> => knowledgeFactsRead ??= (async () => {
    const [verified, documents, activity] = await Promise.all([live(), documentFacts(), activityFacts()])
    const versions = documents.sourceFacts.rows.flatMap(row =>
      row.page.publishedVersion ? [row.page.publishedVersion] : [])
    const basis = [...versions.flatMap(version => version.basisScopes),
      ...(activity.message?.basisScopes ?? []), ...(activity.run?.basisScopes ?? []),
      ...activity.children.flatMap(child => [...child.basisScopes,
        ...(child.source?.triggerMessage?.basisScopes ?? [])])]
    const ids = (type: string) => basis.filter(scope => scope.scopeType === type).map(scope => scope.scopeId)
    return readKnowledgeUserFacts(deps.prisma, {
      organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
      teamId: actor.tenant.teamId ?? null, uoaMembershipVerified: verified.kind === 'uoa',
    }, verified, { scopes: basis, agentIds: [...new Set([agentId, ...ids('agent')])],
      projectIds: [...new Set([...(documents.space ? [documents.space.projectId] : []), ...ids('project')])],
      channelIds: [...new Set([...ids('channel'), ...(activity.message?.disclosureSources
        .map(source => source.sourceChannelId) ?? []), ...versions.flatMap(version =>
        version.disclosureSources.map(source => source.sourceChannelId)),
        ...(activity.message ? [activity.message.thread.channelId] : []),
        ...(activity.run ? [activity.run.thread.channelId] : []),
        ...activity.children.flatMap(child => child.source ? [child.source.thread.channelId] : [])])] })
  })()
  const editReadFacts = async (): Promise<AgentEditReadFacts> => {
    const facts = await knowledgeFacts()
    return { agentId, organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
      teamId: actor.tenant.teamId ?? null, accessible: await accessible(),
      uoaMembershipVerified: (await live()).kind === 'uoa',
      localMembership: facts?.localActive ? { role: facts.localRole, deactivatedAt: null } : null }
  }
  let viewerRead: KnowledgeViewerRead | undefined
  const knowledgeViewer = (): KnowledgeViewerRead => viewerRead ??= live().then(async verified =>
    knowledge.buildViewer(actor, verified, await knowledgeFacts() ?? undefined))
  return { actor, agentId, live, accessible, visibility, record, scope, mailbox, knowledgeViewer,
    agentFacts, documentHome, documentSpace, knowledgeFacts, coreSourceFacts, readCoreMarkdown,
    fundingFacts, attentionFacts, editReadFacts, mailboxFacts, activityFacts }
}

export type AgentPageRead = ReturnType<typeof createAgentPageRead>
