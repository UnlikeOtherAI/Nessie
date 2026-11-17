import { resolveGranterViewers, disclosureGranterSourceKey, type DisclosureOriginalAuthority } from './disclosure-granters.js'
import {
  viewerSatisfiesBasis,
  type BasisScopeRow,
  type DisclosureViewer,
} from './disclosure-predicate.js'
import type { LiveEntitlements } from './uoa-live-entitlements.js'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  resolveDisclosureViewer,
  type DisclosureAccessPrisma,
} from './disclosure-viewer.js'
export {
  resolveDisclosureViewer,
  resolveSoleReaderScopes,
  type DisclosureAccessPrisma,
  type DisclosureViewerAuthority,
} from './disclosure-viewer.js'

const liveGrantFilter = (now: Date) => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
})

type MessageGrantRow = { id?: string; grantActorContext?: unknown; grantedByUserId: string; messageId: string | null }
export type DisclosureSource = {
  sourceAuthorUserId: string | null
  sourceChannelId: string
}

/** Server-only, request-local channel and viewer facts; not a grant or execution receipt. */
export type DisclosureBasisReadFacts = {
  organizationId: string; userId: string; channelId: string; owningTeamId: string | null
  viewer: DisclosureViewer
}

type ScopeGrantRow = {
  id?: string
  grantActorContext?: unknown
  agentId: string
  destinationChannelId?: string
  grantedByUserId: string
  sourceScopeId: string
  sourceScopeType: string
}

/**
 * Every grant that could lift a restriction for this viewer, over any number of
 * messages, in two grant queries. Legacy channel-basis checks may make one
 * additional bounded channel lookup before these rows are fetched.
 *
 * `messageIds` is filtered to the messages that actually carry a basis before
 * it gets here: `message_id` is a uuid column, so an empty list must be skipped
 * rather than queried with a placeholder — an empty string reaches Postgres as
 * an invalid uuid and throws, which would turn "is this readable?" into a 500.
 */
const fetchGrantRows = async (
  prisma: DisclosureAccessPrisma,
  input: {
    agentIds: readonly string[]
    channelIds: readonly string[]
    messageIds: readonly string[]
    organizationId: string
    viewerChannelIds: readonly string[]
    viewerUserId: string
  },
): Promise<{ messageGrants: MessageGrantRow[]; scopeGrants: ScopeGrantRow[] }> => {
  const now = new Date()
  const [messageGrants, scopeGrants] = await Promise.all([
    input.messageIds.length > 0
      ? prisma.disclosureGrant.findMany({
        where: {
          messageId: { in: [...input.messageIds] },
          organizationId: input.organizationId,
          revokedAt: null,
          AND: [
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
            { OR: [
              { audienceKind: 'user', audienceId: input.viewerUserId },
              { audienceKind: 'channel', audienceId: { in: [...input.viewerChannelIds] } },
            ] },
          ],
        },
        select: { id: true, grantActorContext: true, grantedByUserId: true, messageId: true },
      })
      : Promise.resolve([]),
    input.agentIds.length > 0
      ? prisma.scopeDisclosureGrant.findMany({
        where: {
          organizationId: input.organizationId,
          destinationChannelId: input.channelIds.length === 1
            ? input.channelIds[0]
            : { in: [...input.channelIds] },
          agentId: { in: [...input.agentIds] },
          ...liveGrantFilter(now),
        },
        select: {
          id: true, grantActorContext: true, agentId: true,
          destinationChannelId: true,
          grantedByUserId: true,
          sourceScopeId: true,
          sourceScopeType: true,
        },
      })
      : Promise.resolve([]),
  ])
  return { messageGrants, scopeGrants }
}

/**
 * A public destination does not require a ChannelMember row. A grant to that
 * exact channel therefore reaches every active reader of its thread, while a
 * private destination remains limited to its explicit member scopes.
 */
const readableGrantAudienceChannelIds = async (
  prisma: DisclosureAccessPrisma,
  input: {
    channelIds: readonly string[]
    organizationId: string
    viewerChannelIds: readonly string[]
  },
): Promise<readonly string[]> => {
  const missing = input.channelIds.filter((channelId) => !input.viewerChannelIds.includes(channelId))
  if (missing.length === 0) return input.viewerChannelIds
  const destinations = await prisma.channel.findMany({
    where: {
      id: { in: missing },
      organizationId: input.organizationId,
      visibility: 'public',
    },
    select: { id: true },
  })
  return [...input.viewerChannelIds, ...destinations.map((destination) => destination.id)]
}

/** Rules that decide whether an old grant may lift this particular basis. */
type GrantPolicy = {
  /** A private-lineage message grant must have been made by this one author. */
  messageGrantAuthorId?: string
  messageGrantsAllowed: boolean
  /** Standing grants must never publish private lineage. */
  scopeGrantsAllowed: boolean
}

const scopeKey = (scope: BasisScopeRow) => `${scope.scopeType}:${scope.scopeId}`

const resolveGrantPolicies = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  subjects: readonly DisclosureGrantSubject[],
): Promise<Map<string, GrantPolicy>> => {
  const channelIds = [...new Set(subjects.flatMap((subject) =>
    subject.basis.filter((scope) => scope.scopeType === 'channel').map((scope) => scope.scopeId)))]
  const publicChannelIds = new Set<string>()
  if (channelIds.length > 0) {
    const channels = await prisma.channel.findMany({
      where: { id: { in: channelIds }, organizationId },
      select: { id: true, visibility: true },
    })
    for (const channel of channels) {
      if (channel.visibility === 'public') publicChannelIds.add(channel.id)
    }
  }

  const policies = new Map<string, GrantPolicy>()
  for (const subject of subjects) {
    const sources = subject.disclosureSources ?? []
    const sourceChannelIds = new Set(sources.map((source) => source.sourceChannelId))
    // A source record must account for every non-public channel scope. A
    // partial legacy backfill is not consent for the private source it missed.
    const hasUnattributedNonPublicChannel = subject.basis.some((scope) =>
      scope.scopeType === 'channel'
      && !sourceChannelIds.has(scope.scopeId)
      && !publicChannelIds.has(scope.scopeId))
    if (sources.length > 0) {
      const authorIds = new Set(sources.map((source) => source.sourceAuthorUserId))
      const soleAuthor = authorIds.size === 1 && !authorIds.has(null)
      policies.set(subject.messageId, {
        ...(soleAuthor ? { messageGrantAuthorId: [...authorIds][0] ?? undefined } : {}),
        messageGrantsAllowed: soleAuthor && !hasUnattributedNonPublicChannel,
        scopeGrantsAllowed: false,
      })
      continue
    }
    // A legacy basis with no source author is safe to grant only when every
    // channel it names is demonstrably public. Missing/renamed rows fail closed.
    policies.set(subject.messageId, hasUnattributedNonPublicChannel
      ? { messageGrantsAllowed: false, scopeGrantsAllowed: false }
      : { messageGrantsAllowed: true, scopeGrantsAllowed: true })
  }
  return policies
}

/** The scope keys one basis gains from grant rows already fetched and re-checked. */
const grantedKeysForBasis = (input: {
  basis: readonly BasisScopeRow[]
  granterViewers: Map<string, DisclosureViewer>
  messageGrants: readonly MessageGrantRow[]
  policy: GrantPolicy
  scopeGrants: readonly ScopeGrantRow[]
}): Set<string> => {
  const granted = new Set<string>()
  for (const grant of input.messageGrants) {
    const granter = input.granterViewers.get(disclosureGranterSourceKey(grant))
    if (
      input.policy.messageGrantsAllowed
      && (
        input.policy.messageGrantAuthorId === undefined
        || grant.grantedByUserId === input.policy.messageGrantAuthorId
      )
      && granter
      && viewerSatisfiesBasis(input.basis, granter)
    ) {
      for (const scope of input.basis) granted.add(scopeKey(scope))
    }
  }
  if (!input.policy.scopeGrantsAllowed) return granted
  for (const grant of input.scopeGrants) {
    const granter = input.granterViewers.get(disclosureGranterSourceKey(grant))
    if (
      granter
      && viewerSatisfiesBasis(
        [{ scopeId: grant.sourceScopeId, scopeType: grant.sourceScopeType }],
        granter,
      )
    ) {
      granted.add(`${grant.sourceScopeType}:${grant.sourceScopeId}`)
    }
  }
  return granted
}

/** One restricted message as the grant resolver needs to see it. */
export type DisclosureGrantSubject = {
  agentId: string | null
  basis: readonly BasisScopeRow[]
  messageId: string
  /** Durable original private-message lineage, when this is a Message basis. */
  disclosureSources?: readonly DisclosureSource[]
  /** The destination channel decides which standing grant can lift this row. */
  destinationChannelId?: string
}

/**
 * Scope keys a viewer holds through a still-valid disclosure grant, for a whole
 * page of messages at once, keyed by message id.
 *
 * The per-message form below is this same resolution over one subject. Read
 * paths that withhold more than one row — a channel page, a reply
 * conversation's read acknowledgement — must use this one: resolving grants a
 * row at a time cost two round trips per withheld row, in series, on the two
 * most-executed reads in the product.
 */
export const resolveGrantedScopeKeysForMessages = async (
  prisma: DisclosureAccessPrisma,
  input: DisclosureOriginalAuthority & {
    channelId: string
    messages: readonly DisclosureGrantSubject[]
    organizationId: string
    viewerChannelIds: readonly string[]
    viewerUserId: string | null
  },
): Promise<Map<string, Set<string>>> => {
  const resolved = new Map<string, Set<string>>()
  const restricted = input.viewerUserId
    ? input.messages.filter((message) => message.basis.length > 0)
    : []
  for (const message of input.messages) resolved.set(message.messageId, new Set<string>())
  if (restricted.length === 0 || !input.viewerUserId) return resolved

  const policies = await resolveGrantPolicies(prisma, input.organizationId, restricted)
  const channelIds = [...new Set(restricted.map((message) => message.destinationChannelId ?? input.channelId))]
  const audienceChannelIds = await readableGrantAudienceChannelIds(prisma, {
    channelIds,
    organizationId: input.organizationId,
    viewerChannelIds: input.viewerChannelIds,
  })
  const { messageGrants, scopeGrants } = await fetchGrantRows(prisma, {
    agentIds: [...new Set(restricted.flatMap((message) =>
      message.agentId && policies.get(message.messageId)?.scopeGrantsAllowed
        ? [message.agentId]
        : []))],
    channelIds,
    messageIds: restricted.map((message) => message.messageId),
    organizationId: input.organizationId,
    viewerChannelIds: audienceChannelIds,
    viewerUserId: input.viewerUserId,
  })
  const granterViewers = await resolveGranterViewers(
    prisma,
    input.organizationId,
    input.channelId,
    [
      ...messageGrants,
      ...scopeGrants,
    ],
    restricted.flatMap((message) => message.basis), input,
  )

  for (const message of restricted) {
    resolved.set(message.messageId, grantedKeysForBasis({
      basis: message.basis,
      granterViewers,
      messageGrants: messageGrants.filter((grant) => grant.messageId === message.messageId),
      policy: policies.get(message.messageId)
        ?? { messageGrantsAllowed: false, scopeGrantsAllowed: false },
      scopeGrants: message.agentId === null
        ? []
        : scopeGrants.filter((grant) =>
          grant.agentId === message.agentId
          && (grant.destinationChannelId ?? input.channelId)
            === (message.destinationChannelId ?? input.channelId)),
    }))
  }
  return resolved
}

/**
 * The messages shared into one room, and who shared each: a live message grant
 * whose audience is that channel, whose granter still reads everything the
 * message was built from, under the same author rule as every read. A shared
 * post is the room's to read, so an agent in that room reads it — and builds
 * on it — as the room does (docs/standards/disclosure-boundaries.md → "A post
 * shared into a room is the room's"). A share to one person is not a share to
 * the room and never counts here.
 */
export const resolveRoomSharedMessages = async (
  prisma: DisclosureAccessPrisma,
  input: DisclosureOriginalAuthority & {
    channelId: string
    messages: readonly DisclosureGrantSubject[]
    organizationId: string
  },
): Promise<Map<string, string>> => {
  const shared = new Map<string, string>()
  const restricted = input.messages.filter((message) => message.basis.length > 0)
  if (restricted.length === 0) return shared
  const now = new Date()
  const grants = await prisma.disclosureGrant.findMany({
    where: {
      audienceId: input.channelId,
      audienceKind: 'channel',
      messageId: { in: restricted.map((message) => message.messageId) },
      organizationId: input.organizationId,
      ...liveGrantFilter(now),
    },
    select: { id: true, grantActorContext: true, grantedByUserId: true, messageId: true },
  })
  if (grants.length === 0) return shared
  const [policies, granterViewers] = await Promise.all([
    resolveGrantPolicies(prisma, input.organizationId, restricted),
    resolveGranterViewers(prisma, input.organizationId, input.channelId,
      grants, restricted.flatMap((message) => message.basis), input),
  ])
  for (const message of restricted) {
    const policy = policies.get(message.messageId)
    if (!policy) continue
    for (const grant of grants.filter((row) => row.messageId === message.messageId)) {
      const covered = grantedKeysForBasis({
        basis: message.basis,
        granterViewers,
        messageGrants: [grant],
        policy,
        scopeGrants: [],
      })
      if (message.basis.every((scope) => covered.has(scopeKey(scope)))) {
        shared.set(message.messageId, grant.grantedByUserId)
        break
      }
    }
  }
  return shared
}

/**
 * Scope keys a viewer holds through a still-valid disclosure grant. Grant
 * granters are rechecked at delivery time, keeping revocation immediate.
 */
export const resolveGrantedDisclosureScopeKeys = async (
  prisma: DisclosureAccessPrisma,
  input: DisclosureOriginalAuthority & {
    agentId: string | null
    basis: readonly BasisScopeRow[]
    channelId: string
    /**
     * The message the basis is attached to, or null for a basis that belongs to
     * no single message — a run's own `RunBasisScope` ledger. Per-message grants
     * simply cannot match in that case, which is the correct reading: sharing
     * one reply does not publish the reasoning of every run in the room.
     */
    messageId: string | null
    /** See DisclosureGrantSubject; absent for a run-level ledger. */
    disclosureSources?: readonly DisclosureSource[]
    organizationId: string
    viewerChannelIds: readonly string[]
    viewerUserId: string | null
  },
): Promise<Set<string>> => {
  if (input.basis.length === 0 || !input.viewerUserId) return new Set<string>()

  const subject: DisclosureGrantSubject = {
    agentId: input.agentId,
    basis: input.basis,
    ...(input.disclosureSources ? { disclosureSources: input.disclosureSources } : {}),
    messageId: input.messageId ?? '__run_basis__',
  }
  const policy = (await resolveGrantPolicies(prisma, input.organizationId, [subject])).get(subject.messageId)
    ?? { messageGrantsAllowed: false, scopeGrantsAllowed: false }
  const audienceChannelIds = await readableGrantAudienceChannelIds(prisma, {
    channelIds: [input.channelId],
    organizationId: input.organizationId,
    viewerChannelIds: input.viewerChannelIds,
  })
  const { messageGrants, scopeGrants } = await fetchGrantRows(prisma, {
    agentIds: input.agentId && policy.scopeGrantsAllowed ? [input.agentId] : [],
    channelIds: [input.channelId],
    messageIds: input.messageId ? [input.messageId] : [],
    organizationId: input.organizationId,
    viewerChannelIds: audienceChannelIds,
    viewerUserId: input.viewerUserId,
  })
  const granterViewers = await resolveGranterViewers(
    prisma,
    input.organizationId,
    input.channelId,
    [
      ...messageGrants,
      ...scopeGrants,
    ],
    input.basis, input,
  )
  return grantedKeysForBasis({
    basis: input.basis,
    granterViewers,
    messageGrants,
    policy,
    scopeGrants,
  })
}

/** Revalidates whether a user may see a message's restricted reply at send time. */
export const canUserReadDisclosureBasis = async (
  prisma: DisclosureAccessPrisma,
  input: DisclosureOriginalAuthority & {
    agentId: string | null
    basis: readonly BasisScopeRow[]
    channelId: string
    /** Null for a run-level basis; see `resolveGrantedDisclosureScopeKeys`. */
    messageId: string | null
    /** See DisclosureGrantSubject; absent for a run-level ledger. */
    disclosureSources?: readonly DisclosureSource[]
    organizationId: string
    /** Only queue delivery may revalidate its stored, scoped product link. */
    allowStoredUoaIdentity?: boolean
    /** Fresh server-resolved reader proof; never a client or model assertion. */
    liveEntitlements?: LiveEntitlements
    uoaIdentity?: UoaSessionIdentity
    userId: string
    readFacts?: DisclosureBasisReadFacts
  },
): Promise<boolean> => {
  // The reader is judged in the team of the room the reply is in.
  const facts = input.readFacts
  const exact = facts?.organizationId === input.organizationId && facts.userId === input.userId
    && facts.channelId === input.channelId && input.liveEntitlements
    && input.liveEntitlements.kind !== 'denied'
    && input.liveEntitlements.organizationId === input.organizationId && input.liveEntitlements.userId === input.userId
    && facts.viewer.kind === 'user' && facts.viewer.userId === input.userId
    && facts.viewer.teamId === facts.owningTeamId
    && (input.liveEntitlements.kind !== 'uoa' || !facts.owningTeamId
      || input.liveEntitlements.teamIds.includes(facts.owningTeamId))
  const viewer = exact ? facts.viewer : await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    requiredScopes: input.basis, sourceActor: input.sourceActor,
    allowStoredUoaIdentity: input.allowStoredUoaIdentity,
    liveEntitlements: input.liveEntitlements,
    teamId: await resolveChannelOwningTeamId(prisma, {
      channelId: input.channelId,
      organizationId: input.organizationId,
    }),
    uoaIdentity: input.uoaIdentity,
  })
  if (viewer.kind !== 'user') return false
  if (viewerSatisfiesBasis(input.basis, viewer)) return true

  const granted = await resolveGrantedDisclosureScopeKeys(prisma, {
    agentId: input.agentId,
    basis: input.basis,
    channelId: input.channelId,
    ...(input.disclosureSources ? { disclosureSources: input.disclosureSources } : {}),
    messageId: input.messageId,
    organizationId: input.organizationId,
    viewerChannelIds: viewer.scopes
      .filter((scope) => scope.scopeType === 'channel')
      .map((scope) => scope.scopeId),
    viewerUserId: viewer.userId, sourceActor: input.sourceActor,
    humanAuthorityAdmission: input.humanAuthorityAdmission,
  })
  return viewerSatisfiesBasis(input.basis, viewer, granted)
}
