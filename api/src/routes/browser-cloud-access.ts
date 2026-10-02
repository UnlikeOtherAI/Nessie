import type { Prisma } from '@prisma/client'
import {
  agentBrowserScope,
  browserTeamForChannel,
  chooseBrowserSession,
  hasActiveSessionControlClaim,
  isPrivateBrowserHome,
  selfConversationTeam,
  loadAgentBrowserLoginStatus,
  userMayClaimCloudBrowserSessionControl,
  viewerMaySeeAgentBrowser,
} from '@nessie/browser-cloud'
import { browserViewportOrDefault, type BrowserViewport } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { BROWSER_OPEN_TOOL_ID, agentHoldsExplicitBuiltin } from '@nessie/runtime'
import { isAgentAccessibleToActor, isGroupDm } from '@nessie/team-admin'
import { z } from 'zod'

import { findThreadForUser } from '../services/message-read-state.js'
import type { RouteDeps } from './types.js'

/**
 * Cloud-browser audience and control authority.
 *
 * The browser route deliberately calls these helpers for every read and human
 * action. A thread membership is only the first gate: a browser that a person
 * requested or is currently controlling is their private surface even when the
 * thread itself is shared.
 *
 * Which store an agent's Browser column shows a viewer in a conversation:
 * the session the agent's own `browser_open` would default to there
 * (`chooseBrowserSession`) — the viewer's personal session in their private
 * conversation with their personal agent or a global agent, the team session
 * everywhere else. `teamId` is the request's team, already matched to the
 * thread (`browserTeamForThread`); null is no store at all.
 */
export const browserScopeFor = async (
  prisma: RouteDeps['prisma'],
  input: {
    organizationId: string
    agentId: string
    viewerId: string
    teamId: string | null
    channelId: string
    threadId: string
  },
): Promise<{ where: Prisma.AgentBrowserWhereInput; principalUserId: string | null } | null> => {
  if (!input.teamId) return null
  const choice = await chooseBrowserSession(prisma, {
    organizationId: input.organizationId,
    agentId: input.agentId,
    channelId: input.channelId,
    threadId: input.threadId,
    personUserId: input.viewerId,
    selectedTeamId: input.teamId,
  })
  if ('refused' in choice || choice.kind === 'private') return null
  const principalUserId = choice.kind === 'personal' ? choice.userId : null
  return { where: agentBrowserScope({ teamId: choice.teamId, principalUserId }), principalUserId }
}

/**
 * The store an agent's own page shows, where there is no conversation: a team
 * agent's team session, otherwise the viewer's own personal session — and a
 * private agent's only to its owner.
 */
export const browserScopeForAgentPage = async (
  prisma: RouteDeps['prisma'],
  input: { organizationId: string; agentId: string; viewerId: string; teamId: string | null },
): Promise<{ where: Prisma.AgentBrowserWhereInput; principalUserId: string | null } | null> => {
  if (!input.teamId) return null
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: { ownerUserId: true, systemManaged: true, visibility: true },
  })
  if (!agent) return null
  if (agent.visibility === 'private' && agent.ownerUserId !== input.viewerId) return null
  const principalUserId = agent.visibility === 'private' || agent.systemManaged ? input.viewerId : null
  return { where: agentBrowserScope({ teamId: input.teamId, principalUserId }), principalUserId }
}

/**
 * The team a browser request reads and writes: the request's selected team
 * (`tenant.teamId`). A thread whose channel belongs to another team answers
 * as missing, so a store of that team is never reached from here.
 */
export const browserTeamForThread = async (
  prisma: RouteDeps['prisma'],
  input: { channelId: string; organizationId: string; selectedTeamId: string | null | undefined },
): Promise<string | null> => {
  if (!input.selectedTeamId) return null
  const team = await browserTeamForChannel(prisma, input)
  return team === input.selectedTeamId ? team : null
}

export const browserSessionIsShared = (input: {
  principalUserId?: string | null
  agentVisibility: string
}): boolean => input.principalUserId === null && input.agentVisibility !== 'private'

/** The site a URL is on, for a reader who may know where but not what. */
export const originOf = (url: string): string => {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

/**
 * Whether the agent of a session holds the browser grant. A person's direct
 * session has no agent: it was admitted on the person's own rights
 * (`loadViewableSession`), so there is no agent grant to need.
 */
export const agentHasBrowserOpenGrant = async (
  prisma: RouteDeps['prisma'],
  input: { agentId: string | null; organizationId: string },
): Promise<boolean> => {
  if (input.agentId === null) return true
  const agent = await prisma.agent.findFirst({
    select: { agentKind: true, toolPolicy: true },
    where: { id: input.agentId, organizationId: input.organizationId },
  })
  return agent ? agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID) : false
}

/**
 * Decides the audience before a session detail, screenshot, or human action.
 *
 * A person-requested session is private from its first allocation. This closes
 * the former handover window where a team member could watch a login page
 * before Done. An active control lease is also private to its holder. Only an
 * unattended, unsigned agent run is observable by other thread members.
 */
export const viewerMaySeeCloudBrowserSession = (input: {
  agentBrowserId: string | null
  agentBrowserPrincipalUserId?: string | null
  authenticated: boolean
  controlClaimedAt: Date | null
  controlledByUserId: string | null
  durableBrowserAllowed: boolean
  requestedByUserId: string | null
  runId: string | null
  viewerId: string
  personalAccessGrant?: { expiresAt: Date; status: string; userId: string } | null
  now?: Date
}): boolean => {
  const personalGrant = input.personalAccessGrant
  if (personalGrant) {
    return personalGrant.status === 'active'
      && personalGrant.expiresAt > (input.now ?? new Date())
      && personalGrant.userId === input.viewerId
  }
  const claimIsActive = hasActiveSessionControlClaim(input, input.now)
  if (claimIsActive) return input.controlledByUserId === input.viewerId
  if (input.runId === null) {
    return input.requestedByUserId === input.viewerId
  }
  if (!input.authenticated && input.agentBrowserPrincipalUserId !== null
    && input.agentBrowserPrincipalUserId !== undefined) {
    return input.agentBrowserPrincipalUserId === input.viewerId
  }
  if (!input.authenticated) return true
  return input.agentBrowserId !== null && input.durableBrowserAllowed
}

export type BrowserSessionViewerMode = 'controller' | 'observer'

export interface ViewableCloudBrowserSession {
  id: string
  threadId: string
  /** Null for a person's direct session, which has no agent. */
  agentId: string | null
  agentName: string | null
  sessionKind: 'team' | 'personal' | 'private'
  requestedByUserId: string | null
  runId: string | null
  status: string
  interactionTransport: 'legacy' | 'mediated'
  /** A task-scoped grant has its own fixed expiry and cannot be extended. */
  personalAccess: boolean
  personalAccessGrantId: string | null
  startedAt: Date
  endedAt: Date | null
  controlledByUserId: string | null
  controlClaimedAt: Date | null
  controlLeaseActive: boolean
  browserbaseSessionId: string | null
  expiresAt: Date
  agentBrowserId: string | null
  connectionProjectId: string | null
  connectionApiKeyRef: string
  shared: boolean
  viewport: BrowserViewport
  /** Human input is private-home only; team viewers are always observers. */
  canControl: boolean
  viewerMode: BrowserSessionViewerMode
}

const VIEWABLE_SELECT = {
  id: true,
  threadId: true,
  agentBrowserId: true,
  authenticated: true,
  requestedByUserId: true,
  agentId: true,
  runId: true,
  sessionKind: true,
  status: true,
  interactionTransport: true,
  startedAt: true,
  endedAt: true,
  controlledByUserId: true,
  controlClaimedAt: true,
  browserbaseSessionId: true,
  viewportHeight: true,
  viewportWidth: true,
  expiresAt: true,
  agent: { select: { name: true, systemManaged: true, visibility: true } },
  agentBrowser: {
    select: { principalUserId: true, teamId: true, viewportHeight: true, viewportWidth: true },
  },
  connection: { select: { projectId: true, apiKeyRef: true } },
  personalAccessGrant: {
    select: { agentId: true, expiresAt: true, id: true, status: true, threadId: true, userId: true },
  },
} as const

const viewableOf = (
  session: Prisma.CloudBrowserSessionGetPayload<{ select: typeof VIEWABLE_SELECT }>,
  input: { agentName: string | null; canControl: boolean; shared?: boolean; viewerId: string },
): ViewableCloudBrowserSession => {
  const controlLeaseActive = hasActiveSessionControlClaim(session)
  const isController = controlLeaseActive && session.controlledByUserId === input.viewerId
  return {
    id: session.id,
    threadId: session.threadId,
    agentId: session.agentId,
    agentName: input.agentName,
    requestedByUserId: session.requestedByUserId,
    runId: session.runId,
    sessionKind: session.sessionKind,
    status: session.status,
    interactionTransport: session.interactionTransport,
    personalAccess: session.personalAccessGrant !== null,
    personalAccessGrantId: session.personalAccessGrant?.id ?? null,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    controlledByUserId: session.controlledByUserId,
    controlClaimedAt: session.controlClaimedAt,
    controlLeaseActive,
    browserbaseSessionId: session.browserbaseSessionId,
    expiresAt: session.expiresAt,
    connectionProjectId: session.connection.projectId,
    agentBrowserId: session.agentBrowserId,
    connectionApiKeyRef: session.connection.apiKeyRef,
    // A person's direct session is theirs alone.
    shared: input.shared ?? false,
    viewport: browserViewportOrDefault({
      height: session.viewportHeight ?? session.agentBrowser?.viewportHeight ?? null,
      width: session.viewportWidth ?? session.agentBrowser?.viewportWidth ?? null,
    }),
    canControl: input.canControl,
    viewerMode: isController ? 'controller' : 'observer',
  }
}

/**
 * A group conversation that has shrunk to its one remaining member passes the
 * participants test (`selfConversationTeam`) without being the person's
 * conversation with themselves. Whether a direct message is a group is the
 * channel model's own rule (`isGroupDm`), not read from its key here.
 */
export const isGroupConversation = async (
  prisma: RouteDeps['prisma'],
  threadId: string,
): Promise<boolean> => {
  const thread = await prisma.thread.findUnique({
    where: { id: threadId },
    select: { channel: { select: { dmKey: true, systemChannelType: true, type: true } } },
  })
  return !thread || isGroupDm(thread.channel)
}

export const loadViewableSession = async (
  prisma: RouteDeps['prisma'],
  input: {
    actorContext: Parameters<RouteDeps['isAgentAccessibleToActor']>[0]
    sessionId: string
  },
): Promise<ViewableCloudBrowserSession | null> => {
  const session = await prisma.cloudBrowserSession.findFirst({
    where: { id: input.sessionId, organizationId: input.actorContext.tenant.organizationId },
    select: VIEWABLE_SELECT,
  })
  if (!session || session.expiresAt <= new Date()) return null
  // A Browserbase URL minted before the mediated transport cutover cannot be
  // revoked individually. Keep that legacy session off every Nessie surface;
  // the lifecycle reaper owns stopping its remote browser.
  if (session.interactionTransport !== 'mediated') return null
  if (session.agentBrowserId) {
    // A live browser on another team's store answers as a missing one.
    if (session.agentBrowser?.teamId !== input.actorContext.tenant.teamId) return null
    const loginStatus = await loadAgentBrowserLoginStatus(prisma, session.agentBrowserId)
    if (!loginStatus?.permitsSensitiveUse) return null
  }
  const viewerId = input.actorContext.actor.actorId
  const thread = await findThreadForUser(
    prisma,
    session.threadId,
    viewerId,
    input.actorContext.tenant.organizationId,
    selectedTeamIdOf(input.actorContext.tenant),
  )
  if (!thread) return null
  if (session.agentId === null || session.agent === null) {
    // A person's direct session: theirs alone, in their own conversation with
    // themselves, in the request's team, on a store of that team.
    const selectedTeamId = input.actorContext.tenant.teamId ?? null
    const team = session.runId === null && session.requestedByUserId === viewerId
      ? await selfConversationTeam(prisma, {
        organizationId: input.actorContext.tenant.organizationId,
        selectedTeamId,
        threadId: session.threadId,
        userId: viewerId,
      })
      : null
    if (team === null || team !== selectedTeamId) return null
    if (await isGroupConversation(prisma, session.threadId)) return null
    if (session.agentBrowser !== null && session.agentBrowser.teamId !== team) return null
    return viewableOf(session, {
      agentName: null,
      canControl: await userMayClaimCloudBrowserSessionControl(prisma, {
        sessionId: session.id, teamId: selectedTeamId, userId: viewerId,
      }),
      viewerId,
    })
  }
  const agent = session.agent
  if (session.personalAccessGrant) {
    const grant = session.personalAccessGrant
    if (grant.agentId !== session.agentId || grant.threadId !== session.threadId
      || grant.status !== 'active' || grant.expiresAt <= new Date() || grant.userId !== viewerId
      || !(await isPrivateBrowserHome(prisma, {
        agentId: session.agentId,
        organizationId: input.actorContext.tenant.organizationId,
        threadId: session.threadId,
        userId: viewerId,
      }))) return null
  }
  if (!agent.systemManaged && !(await isAgentAccessibleToActor(
    prisma,
    input.actorContext,
    session.agentId,
  ))) return null
  if (!(await agentInThread(prisma, {
    organizationId: input.actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(input.actorContext.tenant),
    threadId: session.threadId,
    agentId: session.agentId,
    userId: viewerId,
  }))) return null
  const durableBrowserAllowed = session.agentBrowserId && session.authenticated
    ? await viewerMaySeeAgentBrowser(prisma, {
      agentBrowserId: session.agentBrowserId,
      viewerId,
    })
    : false
  if (!viewerMaySeeCloudBrowserSession({
    agentBrowserId: session.agentBrowserId,
    agentBrowserPrincipalUserId: session.agentBrowser?.principalUserId,
    authenticated: session.authenticated,
    controlClaimedAt: session.controlClaimedAt,
    controlledByUserId: session.controlledByUserId,
    durableBrowserAllowed,
    requestedByUserId: session.requestedByUserId,
    runId: session.runId,
    viewerId,
    personalAccessGrant: session.personalAccessGrant,
  })) return null

  return viewableOf(session, {
    agentName: agent.name,
    canControl: await userMayClaimCloudBrowserSessionControl(prisma, { sessionId: session.id, userId: viewerId }),
    shared: browserSessionIsShared({
      agentVisibility: agent.visibility,
      principalUserId: session.agentBrowser?.principalUserId,
    }),
    viewerId,
  })
}

export const agentInThread = async (
  prisma: RouteDeps['prisma'],
  input: { organizationId: string; teamId: string; threadId: string; agentId: string; userId: string },
): Promise<{ channelId: string; teamId: string | null } | null> => {
  if (!z.string().uuid().safeParse(input.threadId).success
    || !z.string().uuid().safeParse(input.agentId).success) return null
  const thread = await findThreadForUser(prisma, input.threadId, input.userId, input.organizationId, input.teamId)
  if (!thread) return null
  const bound = await prisma.agentBinding.count({
    where: {
      agentId: input.agentId,
      channelId: thread.channel.id,
      OR: [{ principalUserId: null }, { principalUserId: input.userId }],
    },
  })
  if (bound === 0) return null
  const channel = await prisma.channel.findUnique({
    where: { id: thread.channel.id },
    select: { teamId: true },
  })
  return { channelId: thread.channel.id, teamId: channel?.teamId ?? null }
}
