import type { BrowserCookieImport, Prisma } from '@prisma/client'
import { isPrivateBrowserHome } from '@nessie/browser-cloud'
import { executorInSelectedTeamWhere } from '@nessie/executor-manage'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { AgentAccessUnavailableError, BROWSER_OPEN_TOOL_ID, agentHoldsExplicitBuiltin,
  prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { browserTeamForThread } from './browser-thread-team.js'

type Database = Prisma.TransactionClient
export type PrivateImportInput = {
  agentId: string; organizationId: string; teamId: string; threadId: string; userId: string
  sourceActor?: AuthorizedActionContext
}

/** Only a canonical private home in the original selected team may receive cookies. */
export const loadFreshPrivateImportTarget = async (prisma: Database, input: PrivateImportInput) => {
  const thread = await prisma.thread.findFirst({ where: { id: input.threadId,
    channel: { organizationId: input.organizationId } }, select: { channelId: true } })
  if (!thread || !await browserTeamForThread(prisma, { organizationId: input.organizationId,
    selectedTeamId: input.teamId, channelId: thread.channelId })) return null
  const [home, agent, personalConnection] = await Promise.all([
    isPrivateBrowserHome(prisma, input),
    prisma.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId },
      select: { agentKind: true, name: true, ownerUserId: true, toolPolicy: true } }),
    prisma.cloudBrowserConnection.count({ where: { organizationId: input.organizationId,
      scope: 'user', status: 'active', userId: input.userId } }),
  ])
  if (!home || !agent || !personalConnection || !agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID)) return null
  return { agentName: agent.name, agentOwnerUserId: agent.ownerUserId }
}

export const cookieImportSourceWhere = async (prisma: Database,
  input: { executorId: string; organizationId: string; teamId: string; userId: string },
): Promise<Prisma.ExecutorWhereInput> => ({
  id: input.executorId, organizationId: input.organizationId, pairingOwnerUserId: input.userId,
  scopeKind: 'private', status: 'online', removedAt: null,
  AND: [await executorInSelectedTeamWhere(prisma, input)],
})

/** A daemon may consume only the human who made this offer, including their original custody. */
export const prepareCookieImportActor = async (
  admission: HumanAuthorityAdmission,
  row: BrowserCookieImport,
): Promise<AuthorizedActionContext | null> => {
  const saved = AuthorizedActionContextSchema.safeParse(row.actorContext)
  if (!saved.success || !row.teamId) return null
  const actor = saved.data
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== row.actorId
    || actor.tenant.organizationId !== row.organizationId || actor.tenant.teamId !== row.teamId) return null
  const prepared = await prepareActorHumanAuthority(admission, actor, { fresh: true })
  if (prepared.decision.status === 'unavailable') throw new AgentAccessUnavailableError()
  return prepared.actorContext ?? null
}

export const cookieImportTargetInput = (
  row: BrowserCookieImport, sourceActor: AuthorizedActionContext,
): PrivateImportInput => ({
  agentId: row.agentId, organizationId: row.organizationId, teamId: row.teamId!,
  threadId: row.threadId, userId: row.actorId, sourceActor,
})
