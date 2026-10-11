import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere } from '@nessie/db'
import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { KelpieError, listKelpieDevices, resolveKelpieOwner, kelpieToolPolicyAllows } from '@nessie/runtime/kelpie'
import { listConfiguredExecutorBrowsers } from '@nessie/executor-manage'
import { BrowserTargetSchema, type AuthorizedActionContext, type BrowserTarget, type BrowserTargetReference } from '@nessie/schemas'
import { findThreadForUser } from './message-read-state.js'

/** Shared presentation, separate authorities and execution adapters. */
export const listBrowserTargets = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, threadId?: string,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<BrowserTarget[]> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) throw new KelpieError(
    'BROWSER_IDENTITY_REQUIRED', 403, 'Browser access requires the requesting person and selected team.')
  const live = await resolveLiveEntitlementDecision(prisma, {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  }, deps)
  if (live.status === 'unavailable') throw new KelpieError('BROWSER_AUTHORITY_UNAVAILABLE', 503, 'Account authority is unavailable.')
  if (live.status !== 'allowed' || live.entitlements.kind === 'uoa' && !live.entitlements.teamIds.includes(actor.tenant.teamId)) {
    throw new KelpieError('BROWSER_TEAM_ACCESS_DENIED', 403, 'Your selected team is no longer available.')
  }
  const thread = threadId ? await findThreadForUser(prisma, threadId, actor.actor.actorId,
    actor.tenant.organizationId, actor.tenant.teamId) : undefined
  if (threadId && !thread) throw new KelpieError('BROWSER_THREAD_NOT_FOUND', 404, 'Conversation not found.')
  const agent = thread?.agentId ? await prisma.agent.findFirst({
    where: { id: thread.agentId, organizationId: actor.tenant.organizationId,
      ...agentWorkingInTeamWhere(actor.tenant.teamId) },
    select: { toolPolicy: true },
  }) : null
  const channel = thread ? await prisma.channel.findUnique({
    where: { id: thread.channelId }, select: { projectId: true },
  }) : null
  const computers = await listConfiguredExecutorBrowsers(prisma, actor, thread?.agentId
    ? { agentId: thread.agentId, projectId: channel?.projectId ?? null } : undefined)
  let personal: BrowserTarget[] = []
  try {
    const owner = await resolveKelpieOwner(prisma, actor, deps)
    personal = (await listKelpieDevices(prisma, owner)).map(device => BrowserTargetSchema.parse({
      reference: { provider: 'kelpie', installationId: device.installationId }, deviceId: device.id,
      label: device.label, platform: device.platform, status: device.status,
      modelReady: device.modelReady, modelInstalled: device.modelInstalled,
      usable: device.status === 'ready' && (!thread?.agentId || Boolean(agent && kelpieToolPolicyAllows(agent.toolPolicy, 'tabs'))),
      ...(thread?.agentId && (!agent || !kelpieToolPolicyAllows(agent.toolPolicy, 'tabs')) ? { reason: 'agent_access' } : {}),
    }))
  } catch (error) {
    // Local installs have no personal UOA Kelpie route; their configured computers remain usable.
    if (!(error instanceof KelpieError) || error.code !== 'KELPIE_IDENTITY_REQUIRED') throw error
  }
  return [...personal, ...computers]
}

export const assertBrowserSelection = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  threadId: string, selection: BrowserTargetReference): Promise<void> => {
  const targets = await listBrowserTargets(prisma, actor, threadId)
  const target = targets.find(value => value.reference.provider === selection.provider
    && (selection.provider === 'kelpie' ? value.reference.provider === 'kelpie'
      && value.reference.installationId === selection.installationId : value.reference.provider === 'executor'
      && value.reference.executorId === selection.executorId && value.reference.handle === selection.handle))
  if (!target || !target.usable) throw new KelpieError('BROWSER_UNAVAILABLE', 403,
    'The selected browser is unavailable to this agent. Open Browsers or manage the agent’s computer access.')
}
