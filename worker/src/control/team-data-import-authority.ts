import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import { readRunAuthorityOrigin, resolveChannelOwningTeamId } from '@nessie/db'
import { prepareSavedActorAuthority, privateTicketOwnerGrantForActor, resolvePrivateTicketWorkAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseOrganizationId, isAdminRole, matchesActorAuthorityReference,
  type TeamDataImportJobPayload } from '@nessie/schemas'
import { canModifyProject } from '@nessie/team-admin'
import { resolveTableViewerForUser, TeamDataRefusalError, type TableImportExecution,
  type TableImportSourceReference, type TableViewer } from '@nessie/team-data'
import { unattendedAgentTableViewer } from '@nessie/team-data/tools'
import { consumePreparedWorkerAuthority, createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../run/human-authority.js'

import { admitImportSource } from './team-data-import-source.js'

type Deps = { prisma: PrismaClient; humanAuthorityAdmission?: HumanAuthorityAdmission }
const denied = (): never => { throw new TeamDataRefusalError({ code: 'not_available', path: '',
  message: 'This import no longer has its original access. Review the rows already imported before starting again.' }) }

const runScope = async (db: PrismaClient, { actor, organizationId, teamId }: TeamDataImportJobPayload) => {
  if (actor.kind !== 'agent' || !actor.runId) return denied()
  const run = await db.run.findFirst({ where: { id: actor.runId, agentId: actor.agentId, cancelRequestedAt: null,
    status: { not: 'cancelled' }, agent: { organizationId, deletedAt: null },
    thread: { channel: { deletedAt: null } } }, select: {
    ticketWorkId: true, ticketWork: { select: { taskId: true } }, thread: { select: { id: true, channel: { select: {
      id: true, organizationId: true, projectId: true, systemChannelType: true, dmKey: true } } } },
    agent: { select: { visibility: true, teamId: true, systemManaged: true } },
  } })
  const room = run?.thread.channel
  if (!run || !room || room.organizationId !== organizationId || room.projectId !== actor.roomProjectId
    || (run.agent.teamId !== teamId && !(run.agent.teamId === null && run.agent.systemManaged))
    || await resolveChannelOwningTeamId(db, { organizationId, channelId: room.id }) !== teamId) return denied()
  return { privateAgent: run.agent.visibility === 'private', ticketWorkId: run.ticketWorkId,
    taskId: run.ticketWork?.taskId, threadId: run.thread.id, room: { ...room,
    organizationId: parseOrganizationId(organizationId), owningTeamId: teamId } }
}

export const prepareImportViewer = async (
  deps: Deps, payload: TeamDataImportJobPayload,
  receipt: { createdBy: string; source: TableImportSourceReference; execution?: TableImportExecution | null },
): Promise<() => Promise<TableViewer>> => {
  const { prisma } = deps
  const { organizationId, teamId, actor } = payload
  const actorRef = actor.kind === 'user' ? `user:${actor.userId}` : `agent:${actor.agentId}`
  if (receipt.createdBy !== actorRef || (receipt.execution && !isDeepStrictEqual(receipt.execution.actor, actor))) {
    // A different delivery cannot change this import, including marking it failed.
    throw new Error('The queued actor does not match this import.')
  }
  let origin = receipt.execution?.origin ?? null
  let run: Awaited<ReturnType<typeof runScope>> | null = null
  if (actor.kind === 'agent') {
    run = await runScope(prisma, payload)
    const runOrigin = await readRunAuthorityOrigin(prisma, { organizationId, runId: actor.runId! })
    if (origin && runOrigin && !matchesActorAuthorityReference(origin, runOrigin)) return denied()
    if (!origin) origin = runOrigin
    if (!origin) return denied()
    if (!runOrigin && (await prisma.organization.findUnique({ where: { id: organizationId },
      select: { externalOrgId: true } }))?.externalOrgId !== null) return denied()
  }
  if (origin && (origin.tenant.organizationId !== organizationId || origin.tenant.teamId !== teamId
    || (origin.actor.actorType === 'agent' && (actor.kind !== 'agent' || origin.actor.actorId !== actor.agentId)))) {
    return denied()
  }
  const userId = actor.kind === 'user' ? actor.userId
    : origin?.actionContext.effectiveUserId ?? (origin?.actor.actorType === 'user' ? origin.actor.actorId : null)
  const person = userId ? await prepareSavedActorAuthority(prisma, { organizationId, teamId, userId, origin },
    deps.humanAuthorityAdmission, undefined, { fresh: true }) : null
  const machine = !userId && origin ? { ...origin, actionContext: { ...origin.actionContext,
    ...(run ? { threadId: run.threadId as NonNullable<typeof origin.actionContext.threadId> } : {}) } } : null
  const machineDecision = machine ? await createWorkerHumanAuthority(deps, machine)().catch(error => {
    if (error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied') return denied()
    throw error
  }) : null
  return async () => {
    const currentRun = actor.kind === 'agent' ? await runScope(prisma, payload) : null
    const decision = await person?.consume(prisma, origin)
    if (decision?.status === 'unavailable' || decision?.status === 'expired') {
      throw new HumanAuthorityDeferredError('unavailable')
    }
    if (person && decision?.status !== 'allowed') return denied()
    if (machine && machineDecision) {
      await consumePreparedWorkerAuthority(prisma, machine, machineDecision).catch(error => {
        if (error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied') return denied()
        throw error
      })
    }
    if (origin?.actionContext.agentCredentialId) {
      const credential = await prisma.agentAccessCredential.findFirst({ where: {
        id: origin.actionContext.agentCredentialId, organizationId, userId: userId ?? '', revokedAt: null,
        scopes: { has: 'documents_write' }, expiresAt: { gt: new Date() },
        OR: [{ teamId }, { teams: { some: { teamId } } }],
      }, select: { tokenVersion: true, user: { select: { tokenVersion: true } } } })
      if (!credential || credential.tokenVersion !== credential.user.tokenVersion) return denied()
    }
    const live = decision?.status === 'allowed' ? decision.entitlements : undefined
    const admin = live?.kind === 'uoa' ? isAdminRole(live.organizationRole) : undefined
    const human = userId && decision?.status === 'allowed' ? await resolveTableViewerForUser(prisma, {
      organizationId, teamId, userId, isOrganizationAdmin: admin,
    }, { canModifyProject: (_reader, member, id) => canModifyProject(prisma, member, id) }) : null
    const prepared = person?.actorContext ?? machine ?? AuthorizedActionContextSchema.parse({
      actor: { actorType: actor.kind, actorId: actor.kind === 'user' ? actor.userId : actor.agentId },
      tenant: { organizationId, teamId }, actionContext: { requestId: payload.importId },
    })
    const sourceActor = { ...prepared, tenant: { ...prepared.tenant, projectId: origin?.tenant.projectId },
      actionContext: { ...prepared.actionContext, channelId: origin?.actionContext.channelId,
        agentId: origin?.actionContext.agentId, toolId: origin?.actionContext.toolId } }
    const localAdmin = userId && live?.kind === 'local' ? isAdminRole((await prisma.organizationMember.findFirst({
      where: { organizationId, userId, deactivatedAt: null }, select: { role: true },
    }))?.role) : false
    let ticketScope: { projectId: string; agentId: string } | undefined
    if (actor.kind === 'agent' && currentRun?.privateAgent
      && (currentRun.ticketWorkId || sourceActor.actionContext.purpose === 'ticket.work')) {
      if (!currentRun.ticketWorkId || !currentRun.taskId || !actor.runId) return denied()
      const ticket = await resolvePrivateTicketWorkAuthority(prisma, { organizationId, agentId: actor.agentId,
        runId: actor.runId, threadId: currentRun.threadId, ticketWorkId: currentRun.ticketWorkId,
        taskId: currentRun.taskId, mode: 'resume' }, { ownerGrant: privateTicketOwnerGrantForActor(sourceActor) })
      if (!ticket || (receipt.execution?.projectId && receipt.execution.projectId !== ticket.projectId)) return denied()
      ticketScope = { projectId: ticket.projectId, agentId: actor.agentId }
    }
    await admitImportSource(prisma, receipt.source, sourceActor, teamId, userId, admin ?? localAdmin,
      currentRun?.room, live, ticketScope)
    if (actor.kind === 'user') return human ?? denied()
    const agent = unattendedAgentTableViewer({ organizationId, teamId, ...actor })
    return human ? { ...agent, readsProject: async id => await agent.readsProject(id)
      && await human.readsProject(id) } : agent
  }
}
