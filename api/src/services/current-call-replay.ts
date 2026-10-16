import { isDeepStrictEqual } from 'node:util'
import type { Prisma, PrismaClient } from '@prisma/client'
import { buildMemberChannelWhere, type RealtimeReplayEvent } from '@nessie/runtime'
import { mapIncomingCallEvent } from '@nessie/team-admin'
import { parseChannelId, parseOrganizationId, parseUserId, WsEventSchema,
  type WsScope } from '@nessie/schemas'
import type { z } from 'zod'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../realtime/delivery-entitlements.js'

type CallEvent = Extract<z.infer<typeof WsEventSchema>, {
  event: 'call.incoming' | 'call.invite.updated' | 'call.updated'
}>
const terminal = new Set(['accepted', 'cancelled', 'declined', 'ended', 'missed'])
const select = {
  id: true, channelId: true, startedById: true, status: true, revision: true,
  meetingUri: true, ringExpiresAt: true,
  channel: { select: { id: true, label: true } },
  startedBy: { select: { id: true, displayName: true, avatarUrl: true } },
  invites: { select: { userId: true, state: true } },
} satisfies Prisma.CallSelect
type Resource = Prisma.CallGetPayload<{ select: typeof select }>

/** Sole-producer call exceptions, never generic reconstruction from first-scope columns. */
export const createCurrentCallReplay = (prisma: Pick<PrismaClient, 'call'>, identity: {
  organizationId: string; userId: string; teamId?: string
}, now = Date.now) => {
  const candidates = new Map<bigint, CallEvent>()
  let resources = new Map<string, Resource>()
  const inviteStates = new Map<string, string>()
  let prepared = false
  let expiresAt = 0
  const parse = (event: RealtimeReplayEvent): CallEvent | null => {
    if (event.deliveryRoutingState !== 'legacy'
      || !['call.incoming', 'call.invite.updated', 'call.updated'].includes(event.eventType)) return null
    const result = WsEventSchema.safeParse(event.payload)
    if (!result.success || !isDeepStrictEqual(result.data, event.payload)
      || result.data.event !== event.eventType) return null
    if (result.data.event === 'call.updated') {
      return event.recipientUserId === null && event.channelId === result.data.data.channelId
        ? result.data : null
    }
    if (result.data.event === 'call.incoming' || result.data.event === 'call.invite.updated') {
      return event.channelId === null && event.recipientUserId === identity.userId ? result.data : null
    }
    return null
  }
  const prepare = async (events: RealtimeReplayEvent[]): Promise<void> => {
    if (prepared) return
    prepared = true
    if (!identity.teamId) return
    const ids = new Set<string>()
    const subjects = new Set([identity.userId])
    for (const event of events) {
      const candidate = parse(event)
      if (!candidate) continue
      candidates.set(event.id, candidate)
      ids.add(candidate.data.callId)
      if (candidate.event === 'call.invite.updated') subjects.add(candidate.data.userId)
    }
    if (!ids.size) return
    expiresAt = now() + REALTIME_ENTITLEMENT_TTL_MS
    const calls = await prisma.call.findMany({ where: {
      id: { in: [...ids] }, channel: buildMemberChannelWhere({ ...identity, teamId: identity.teamId }),
      OR: [{ startedById: identity.userId }, { invites: { some: { userId: identity.userId } } }],
    }, select: { ...select, invites: { where: { userId: { in: [...subjects] } }, select: select.invites.select } } })
    resources = new Map(calls.map((call) => [call.id, call]))
    for (const call of calls) {
      for (const invite of call.invites) inviteStates.set(`${call.id}:${invite.userId}`, invite.state)
    }
  }
  const authorize = async (event: RealtimeReplayEvent): Promise<WsScope[] | null> => {
    if (!prepared || now() >= expiresAt) return null
    const candidate = candidates.get(event.id)
    if (!candidate) return null
    const current = resources.get(candidate.data.callId)
    if (!current || candidate.data.revision > current.revision) return null
    if (candidate.event === 'call.incoming') {
      const incoming = mapIncomingCallEvent(current)
      if (!incoming || !['ringing', 'active'].includes(current.status)
        || inviteStates.get(`${current.id}:${identity.userId}`) !== 'ringing'
        || Date.parse(incoming.expiresAt) <= now()
        || !isDeepStrictEqual({ ...candidate.data, revision: incoming.revision }, incoming)) return null
    } else if (candidate.event === 'call.invite.updated') {
      if (!terminal.has(candidate.data.state)
        || inviteStates.get(`${current.id}:${candidate.data.userId}`) !== candidate.data.state
        || (identity.userId !== candidate.data.userId && identity.userId !== current.startedById)) return null
    } else {
      if (!terminal.has(candidate.data.status) || current.status !== candidate.data.status
        || candidate.data.channelId !== current.channelId
        || candidate.data.meetingUri !== current.meetingUri) return null
      return [{ kind: 'channel', channelId: parseChannelId(current.channelId) }]
    }
    // call-realtime publishes each incoming/invite update separately to one
    // recipient; it never combines audiences. Its row retains that exact user.
    return [{ kind: 'user', organizationId: parseOrganizationId(identity.organizationId),
      userId: parseUserId(identity.userId) }]
  }
  return { prepare, authorize }
}
