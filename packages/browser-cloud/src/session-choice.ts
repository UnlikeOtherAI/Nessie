import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { PreparedUoaEntitlementRead, ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import { isPrivateBrowserHome, type PrivateBrowserHomeDatabase } from './private-browser-home.js'
import { browserTeamForChannel } from './session-team.js'

/**
 * Which browser session an agent may open in a conversation — the plan's
 * table (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md):
 *
 * | Agent                                                  | Team | Personal      | Private |
 * | Team agent, anywhere, incl. a private chat with you    | yes  | never         | yes     |
 * | Your personal agent, or a global agent, in your        | yes  | yours         | yes     |
 * |   private conversation                                 |      |               |         |
 * | A personal or global agent in a shared room            | yes  | no            | yes     |
 *
 * "Your private conversation" is the canonical one-person home of exactly
 * that agent and person (`isPrivateBrowserHome`), and the person must be in
 * the session's team: home keys are organisation-wide, the session is not. A
 * team agent has no such home, so it never reaches a personal session; a
 * personal agent in a shared room gets only the team session, so someone
 * else's message there cannot steer its owner's logins.
 *
 * Decided here once, from the database, for the worker's `browser_open` and
 * the API's Browser column alike — never from what the model says.
 */
export type BrowserSessionKind = 'team' | 'personal' | 'private'

export type BrowserSessionChoice =
  | { kind: 'team'; teamId: string }
  | { kind: 'personal'; teamId: string; userId: string }
  | { kind: 'private' }

export type BrowserSessionRefusal =
  /** The conversation is in no team, so it has no team or personal session. */
  | { refused: 'no_team' }
  /** A personal session was asked for where this agent may not open one. */
  | { refused: 'personal_not_here' }

export const BROWSER_SESSION_KINDS: readonly BrowserSessionKind[] = ['personal', 'team', 'private']

export const isBrowserSessionKind = (value: unknown): value is BrowserSessionKind =>
  value === 'team' || value === 'personal' || value === 'private'

type SessionChoiceDatabase = PrivateBrowserHomeDatabase

/** Whether this agent, here, may open this person's personal session in this team. */
export const personalSessionAllowed = async (
  prisma: SessionChoiceDatabase | Prisma.TransactionClient,
  input: { agentId: string; organizationId: string; teamId: string; threadId: string; userId: string;
    uoaIdentity?: UoaSessionIdentity; preparedUoaRead?: PreparedUoaEntitlementRead | null;
    entitlementDeps?: ResolveLiveEntitlementsDeps },
): Promise<boolean> => isPrivateBrowserHome(prisma, input)

export const chooseBrowserSession = async (
  prisma: SessionChoiceDatabase & Pick<PrismaClient, 'channel'>,
  input: {
    organizationId: string
    agentId: string
    channelId: string
    threadId: string
    /** The person the work is for: a run's requester or the home's one member; a viewer in the API. */
    personUserId: string | null
    /** What the call asked for; absent takes the default for this conversation. */
    requested?: BrowserSessionKind | null
    uoaIdentity?: UoaSessionIdentity
    preparedUoaRead?: PreparedUoaEntitlementRead | null
    entitlementDeps?: ResolveLiveEntitlementsDeps
  },
): Promise<BrowserSessionChoice | BrowserSessionRefusal> => {
  if (input.requested === 'private') return { kind: 'private' }
  const teamId = await browserTeamForChannel(prisma, input)
  if (!teamId) return { refused: 'no_team' }
  if (input.requested === 'team') return { kind: 'team', teamId }
  const personal = input.personUserId !== null && await personalSessionAllowed(prisma, {
    agentId: input.agentId,
    organizationId: input.organizationId,
    teamId,
    threadId: input.threadId,
    userId: input.personUserId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    ...(input.preparedUoaRead ? { preparedUoaRead: input.preparedUoaRead } : {}),
    ...(input.entitlementDeps ? { entitlementDeps: input.entitlementDeps } : {}),
  })
  if (personal && input.personUserId) return { kind: 'personal', teamId, userId: input.personUserId }
  if (input.requested === 'personal') return { refused: 'personal_not_here' }
  // The default: personal in the person's private conversation, team elsewhere.
  return { kind: 'team', teamId }
}
