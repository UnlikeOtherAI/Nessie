import type { PrismaClient } from '@prisma/client'

import type { AgentRecord } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError, buildAgentVisibilityWhere } from '@nessie/db'
import { agentActivityInclude } from './agent-activity.js'
import { canModifyChannel } from './resource-authority.js'
import {
  isChannelBindableAgent,
  mapAgentRecord,
  withLiveAgentOwner,
} from './agent-record.js'
import { endStandingPoliciesForAgentUnboundInTransaction } from './standing-policy-fences.js'

type AgentChannelBindingInput = {
  agentId: string
  channelId: string
  organizationId: string
  userId?: string
  /**
   * The person has been shown what this agent's browser is signed in to and
   * has accepted that the new channel's members inherit those sessions.
   * Required only when there is something to inherit.
   */
  confirmBrowserSharing?: boolean
}

export const AGENT_BINDING_ERROR_CODES = {
  PRIVATE_VISIBILITY: 'AGENT_VISIBILITY_PRIVATE',
  BROWSER_LOGINS_PRESENT: 'AGENT_BROWSER_LOGINS_PRESENT',
  CROSS_TEAM: 'AGENT_BINDING_CROSS_TEAM',
  READ_ONLY_CHANNEL: 'AGENT_BINDING_READ_ONLY_CHANNEL',
} as const

export class AgentBindingError extends Error {
  override readonly name = 'AgentBindingError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

export const bindAgentToChannel = async (
  prisma: PrismaClient,
  input: AgentChannelBindingInput,
): Promise<AgentRecord | null> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || (input.userId && input.userId !== authority.scope.principalId)) throw new TeamScopeError()
  const userId = authority.scope.principalId
  if (!await canModifyChannel(prisma, { ...input, userId })) return null
  const [agent, channel] = await Promise.all([
    prisma.agent.findFirst({
      where: {
        id: input.agentId,
        organizationId: input.organizationId, teamId: authority.scope.teamId,
        ...buildAgentVisibilityWhere({ organizationId: input.organizationId, userId }),
      },
      select: {
        agentKind: true,
        delegationMode: true,
        executionMode: true,
        model: true,
        name: true,
        provider: true,
        role: true,
        surfacePolicy: true,
        systemManaged: true,
        systemPrompt: true,
        toolPolicy: true,
        visibility: true,
        ownerUserId: true,
        teamId: true,
      },
    }),
    prisma.channel.findFirst({
      where: {
        id: input.channelId,
        organizationId: input.organizationId, teamId: authority.scope.teamId,
      },
      select: { systemChannelType: true, teamId: true, adminOnlyPosting: true },
    }),
  ])

  if (!agent || !channel) {
    return null
  }
  if (channel.adminOnlyPosting) {
    throw new AgentBindingError(
      AGENT_BINDING_ERROR_CODES.READ_ONLY_CHANNEL,
      'Agents cannot join a read-only channel because only administrators can post there.',
    )
  }

  if (agent.visibility === 'private') {
    // Only the private agent's owner gets the actionable refusal. Everybody
    // else receives the same null/not-found result as an unknown id, so this
    // chokepoint cannot become an existence oracle for private agents.
    if (agent.ownerUserId === userId) {
      throw new AgentBindingError(
        AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY,
        'Private agents cannot be added to channels.',
      )
    }
    return null
  }

  // A shared agent's browser is one cookie jar for everyone who can reach it,
  // and a team is as far as that may go. An organisation-wide Browserbase key
  // does not change this: every team's contexts then live in one project, so
  // the boundary cannot come from the account — it has to come from here.
  // Checked before any login exists, because a binding made today is still
  // there when somebody signs the agent in tomorrow.
  if (agent.teamId && channel.teamId && agent.teamId !== channel.teamId) {
    throw new AgentBindingError(
      AGENT_BINDING_ERROR_CODES.CROSS_TEAM,
      'An agent can only be added to channels in its own team. Its browser and '
      + 'anything it is signed in to are shared with everyone who can reach it, '
      + 'and that sharing stops at the team.',
    )
  }

  // No second agent may ever join a system DM. A system channel is a
  // single-agent surface by construction — one bound agent, one member — and
  // everything built on that (the `effectiveUserId = poster` stamp, the
  // orchestrator's single-candidate fast path, the design transcript staying
  // private) breaks the moment another agent can read and answer in it. The
  // refusal is therefore any non-null `systemChannelType`, not just the PA's.
  if (channel.systemChannelType) return null

  // The agent-side refusal is NOT `systemManaged`: an app-provided shared agent
  // is placeable like any other, and only the Personal Assistant (its own
  // presence path) and an external-agent product (its own per-user DM) are
  // refused here. See `isChannelBindableAgent`.
  if (!isChannelBindableAgent(agent)) return null

  // Binding widens who can reach this agent, and its browser's sign-ins are
  // shared with exactly that audience — so a bind is the moment to confront
  // them, not something to discover afterwards. Checked only for a *new*
  // binding: re-binding a channel the agent is already in widens nothing.
  if (!input.confirmBrowserSharing) {
    const alreadyBound = await prisma.agentBinding.findFirst({
      where: { agentId: input.agentId, channelId: input.channelId },
      select: { id: true },
    })
    if (!alreadyBound) {
      const browser = await prisma.agentBrowser.findFirst({
        where: {
          organizationId: input.organizationId,
          agentId: input.agentId,
          status: 'active',
        },
        select: { logins: { select: { serviceHint: true } } },
      })
      const services = [...new Set(browser?.logins.map((login) => login.serviceHint) ?? [])]
      if (services.length > 0) {
        throw new AgentBindingError(
          AGENT_BINDING_ERROR_CODES.BROWSER_LOGINS_PRESENT,
          `This agent's browser is signed in to ${services.join(', ')}. Everyone in `
          + 'that channel will be able to use those sessions through it, and to read '
          + 'what it reads. Reset the browser first, or confirm to go ahead.',
        )
      }
    }
  }

  await prisma.agentBinding.createMany({
    data: [{
      agentId: input.agentId,
      channelId: input.channelId,
    }],
    // The storage-level partial unique keeps ordinary `(agent, channel)`
    // bindings idempotent while PA presences use their own key.
    skipDuplicates: true,
  })

  const boundAgent = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      organizationId: input.organizationId,
    },
    include: await agentActivityInclude({ organizationId: input.organizationId, userId }),
  })

  return boundAgent ? withLiveAgentOwner(mapAgentRecord(boundAgent), input.organizationId) : null
}

/**
 * Removal must be at least as wide as placement, or a bound agent becomes
 * permanent. This filtered on `systemManaged: false`, which was symmetric only
 * while nothing system-managed could be bound; now that an app-provided shared
 * agent can be placed, the same filter would strand it in the channel forever.
 *
 * The refusal is therefore the Personal Assistant alone — its presence rows are
 * removed by the presence route, and carry a `principalUserId` this delete
 * already excludes. Every other row this path could have written, it can take
 * back; the system-*channel* refusal (bindings there are owned by their
 * bootstrap) is enforced by both callers before this is reached.
 */
export const unbindAgentFromChannel = async (
  prisma: PrismaClient,
  input: AgentChannelBindingInput,
): Promise<void> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== input.organizationId || authority.scope.principalKind !== 'user'
    || (input.userId && input.userId !== authority.scope.principalId)) throw new TeamScopeError()
  const userId = authority.scope.principalId
  if (!await canModifyChannel(prisma, { ...input, userId })) return
  const binding = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      organizationId: input.organizationId, teamId: authority.scope.teamId,
      agentKind: { not: 'personal_assistant' },
      // A private agent's one binding is its owner-only home, provisioned with
      // it and the only conversation it may have; unbinding it would leave a
      // home its owner writes in that the agent never answers. So it is never
      // removable — answered as a binding that is not there, which tells an
      // admin nothing about somebody else's private agent.
      visibility: 'team',
      bindings: {
        some: {
          channelId: input.channelId,
          channel: {
            organizationId: input.organizationId,
            systemChannelType: null,
          },
        },
      },
    },
    select: { id: true },
  })

  if (!binding) return
  await prisma.$transaction(async (tx) => {
    await tx.agentBinding.deleteMany({
      where: {
        agentId: input.agentId,
        channelId: input.channelId,
        principalUserId: null,
      },
    })
    // The agent's trigger in this channel can no longer be worked here: its
    // standing machine access ends with the binding.
    await endStandingPoliciesForAgentUnboundInTransaction(tx, {
      actor: { userId }, agentId: input.agentId, channelId: input.channelId,
    })
  })
}
