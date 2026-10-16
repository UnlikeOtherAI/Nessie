import type { PrismaClient } from '@prisma/client'
import type { NormalisedComment, NormalisedItem } from '@nessie/board-sources'
import type { BoardSourceProvider } from '@nessie/schemas'

import { lockTicketForWork } from './ticket-work-lock.js'
import {
  listDomainBackendTeamPeople,
  type DomainBackendTeamPeopleDeps,
} from './domain-backend-team-people.js'

/**
 * Who a provider's user is here.
 *
 * `BoardSourceIdentityLink` is the only place a provider identity meets a
 * Nessie one, and this module is the only place that writes one without a
 * person choosing it. Two rules shape everything below:
 *
 * - **Nothing here creates a person.** A match is a lookup inside the source
 *   project's exact team. Bound installs use live UOA email and stable local
 *   principal references; only a genuine local install reads local email.
 *   An upstream user with no stable local principal stays a provider fact.
 * - **A person's decision outranks a match.** An external user that already has
 *   a link — including one deliberately left unlinked — is never re-matched, so
 *   an override survives every sync.
 */

export type IdentityTenant = {
  organizationId: string
  /** Jira cloudId, Linear organisation id, or the provider name. */
  externalTenantKey: string
  provider: BoardSourceProvider
}

export type ExternalIdentityCandidate = {
  externalUserId: string
  displayName: string | null
  email: string | null
}

export type ResolvedIdentity = { userId: string | null; agentId: string | null }

export type IdentityLinkProjection = ExternalIdentityCandidate & ResolvedIdentity

/**
 * The tenant one identity mapping covers. Jira's is the site (a 3LO token spans
 * sites, so the container carries it); Linear's is the workspace; the others
 * have no tenant of their own, so the provider name is the key.
 *
 * One definition, because a second reading of "which mapping is this" would
 * silently split one workspace's people into two mapping tables.
 */
export const externalTenantKeyFor = (source: {
  provider: BoardSourceProvider
  container: unknown
  connection?: { externalTenantId?: string }
}): string => {
  const container = (source.container ?? {}) as Record<string, unknown>
  if (source.provider === 'jira') return String(container.cloudId ?? '')
  if (source.provider === 'linear') return source.connection?.externalTenantId ?? ''
  return source.provider
}

/**
 * Provider-tenant mappings are durable associations, not team permissions.
 * Apply context keeps a human mapping only when the source's current team roster
 * still contains that local principal; product agents retain their own mapping.
 */
export const loadIdentityLinks = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  teamId: string | null,
  rosterDeps?: DomainBackendTeamPeopleDeps,
): Promise<Map<string, ResolvedIdentity>> => {
  const links = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: tenant.organizationId,
      provider: tenant.provider,
      externalTenantKey: tenant.externalTenantKey,
    },
    select: { externalUserId: true, userId: true, agentId: true },
  })
  const currentTeamUsers = teamId
    ? new Set((await listDomainBackendTeamPeople(prisma, {
      organizationId: tenant.organizationId, teamId,
    }, rosterDeps)).map(({ userId }) => userId))
    : new Set<string>()
  return new Map(links.flatMap((link) => {
    if (link.userId && !currentTeamUsers.has(link.userId)) return []
    return [[link.externalUserId, { userId: link.userId, agentId: link.agentId }] as const]
  }))
}

/**
 * Link provider users by exact, case-folded email against the **current roster
 * of the source's owning team**. Never fuzzy, never a display-name comparison:
 * a wrong match assigns somebody else's work to a real person.
 *
 * Returns the durable links that resolved the candidates, already re-projected
 * onto tasks mirrored before the match existed. If the insert finds an existing
 * manual row, that durable row wins over this invocation's candidate.
 */
export const autoMatchIdentitiesByEmail = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  candidates: readonly ExternalIdentityCandidate[],
  scope: { teamId: string | null; rosterDeps?: DomainBackendTeamPeopleDeps },
): Promise<IdentityLinkProjection[]> => {
  // One address naming two provider users is not a match anybody can trust, so
  // it matches neither rather than picking the one that happened to sort first.
  const byEmail = new Map<string, ExternalIdentityCandidate | null>()
  for (const candidate of candidates) {
    const email = candidate.email?.trim().toLowerCase()
    if (!email) continue
    byEmail.set(email, byEmail.has(email) ? null : candidate)
  }
  const undecided = [...byEmail.values()].filter(
    (candidate): candidate is ExternalIdentityCandidate => candidate !== null,
  )
  if (undecided.length === 0) return []

  const decided = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: tenant.organizationId,
      provider: tenant.provider,
      externalTenantKey: tenant.externalTenantKey,
      externalUserId: { in: undecided.map((candidate) => candidate.externalUserId) },
    },
    select: { externalUserId: true },
  })
  const alreadyDecided = new Set(decided.map((link) => link.externalUserId))
  const open = undecided.filter((candidate) => !alreadyDecided.has(candidate.externalUserId))
  if (open.length === 0) return []
  // A provider mapping is tenant-scoped, but a new automatic link is only
  // justified by membership in the exact local team that owns this source.
  if (!scope.teamId) return []

  const people = await listDomainBackendTeamPeople(prisma, {
    organizationId: tenant.organizationId,
    teamId: scope.teamId,
  }, scope.rosterDeps)
  const userByEmail = new Map(people.flatMap((person) => person.email
    ? [[person.email.trim().toLowerCase(), person.userId] as const] : []))

  const matched: IdentityLinkProjection[] = []
  for (const candidate of open) {
    const userId = userByEmail.get(candidate.email?.trim().toLowerCase() ?? '')
    if (!userId) continue
    matched.push({ ...candidate, userId, agentId: null })
  }
  if (matched.length === 0) return []

  await prisma.boardSourceIdentityLink.createMany({
    data: matched.map((link) => ({
      organizationId: tenant.organizationId,
      provider: tenant.provider,
      externalTenantKey: tenant.externalTenantKey,
      externalUserId: link.externalUserId,
      externalDisplayName: link.displayName,
      userId: link.userId,
      matchedBy: 'email',
    })),
    // The unique key decides if another sync or a person's manual choice wins
    // this race. Reload below before projecting: `skipDuplicates` does not say
    // which row was retained.
    skipDuplicates: true,
  })
  const durable = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: tenant.organizationId,
      provider: tenant.provider,
      externalTenantKey: tenant.externalTenantKey,
      externalUserId: { in: matched.map((link) => link.externalUserId) },
    },
    select: {
      externalUserId: true,
      externalDisplayName: true,
      userId: true,
      agentId: true,
      matchedBy: true,
    },
  })
  const candidateByExternalUserId = new Map(matched.map((link) => [link.externalUserId, link]))
  const emailMatchedExternalUserIds = new Set(
    durable
      .filter((link) => link.matchedBy === 'email')
      .map((link) => link.externalUserId),
  )
  const resolved = durable.flatMap((link): IdentityLinkProjection[] => {
    const candidate = candidateByExternalUserId.get(link.externalUserId)
    if (!candidate) return []
    return [
      {
        externalUserId: link.externalUserId,
        displayName: link.externalDisplayName,
        email: candidate.email,
        userId: link.userId,
        agentId: link.agentId,
      },
    ]
  })
  // The manual write owns its own reprojection. Reproject only email links
  // from this auto-match path, while returning every durable result so the
  // current sync applies the winning mapping to the incoming item.
  await reprojectIdentityLinks(
    prisma,
    tenant,
    resolved.filter((link) => emailMatchedExternalUserIds.has(link.externalUserId)),
    scope.rosterDeps,
  )
  return resolved
}

/**
 * Auto-match the assignees a page of items actually names, and fold the result
 * into the map the apply context reads.
 *
 * The item's own assignee is the candidate list that matters: it needs no extra
 * provider call, and it covers the person who joined the upstream team after
 * the source was attached. Candidates that resolve to nobody are remembered as
 * unresolved for the rest of the run, so one page of a hundred issues by the
 * same stranger costs one lookup rather than a hundred.
 */
export const autoMatchItemAssignees = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  teamId: string | null,
  items: readonly NormalisedItem[],
  known: Map<string, ResolvedIdentity>,
  rosterDeps?: DomainBackendTeamPeopleDeps,
): Promise<void> =>
  autoMatchPeople(
    prisma,
    tenant,
    { teamId, rosterDeps },
    items.flatMap((item) => (item.assignee ? [item.assignee] : [])),
    known,
  )

/**
 * The same, for the people who wrote comments — on a page's items and on the
 * comment lane alike. Somebody who only ever commented upstream therefore
 * appears in the People table with *Matched by email* exactly as an assignee
 * does, and their comments carry their Nessie identity from the first sync.
 */
export const autoMatchCommentAuthors = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  teamId: string | null,
  comments: readonly NormalisedComment[],
  known: Map<string, ResolvedIdentity>,
  rosterDeps?: DomainBackendTeamPeopleDeps,
): Promise<void> =>
  autoMatchPeople(
    prisma,
    tenant,
    { teamId, rosterDeps },
    comments.flatMap((comment) => (comment.author ? [comment.author] : [])),
    known,
  )

const autoMatchPeople = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  scope: { teamId: string | null; rosterDeps?: DomainBackendTeamPeopleDeps },
  people: readonly { externalUserId: string; displayName: string; email?: string }[],
  known: Map<string, ResolvedIdentity>,
): Promise<void> => {
  const candidates = new Map<string, ExternalIdentityCandidate>()
  for (const person of people) {
    if (!person.email || known.has(person.externalUserId)) continue
    candidates.set(person.externalUserId, {
      externalUserId: person.externalUserId,
      displayName: person.displayName,
      email: person.email,
    })
  }
  if (candidates.size === 0) return

  const matched = await autoMatchIdentitiesByEmail(prisma, tenant, [...candidates.values()], scope)
  for (const externalUserId of candidates.keys()) {
    known.set(externalUserId, { userId: null, agentId: null })
  }
  for (const link of matched) {
    known.set(link.externalUserId, { userId: link.userId, agentId: link.agentId })
  }
}

/**
 * Apply a link to the items already mirrored under it.
 *
 * Without this a mapping only ever reaches items that change afterwards: every
 * card assigned to that person upstream would keep showing an unknown name
 * until somebody upstream happened to touch it. Bounded by the links that
 * actually changed, which in a person's edit is normally one.
 */
export const reprojectIdentityLinks = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
  links: readonly IdentityLinkProjection[],
  rosterDeps?: DomainBackendTeamPeopleDeps,
): Promise<number> => {
  if (links.length === 0) return 0
  const sources = await tenantSources(prisma, tenant)
  if (sources.length === 0) return 0

  const sourcesByTeam = new Map<string, string[]>()
  for (const source of sources) {
    if (!source.teamId) continue
    const sourceIds = sourcesByTeam.get(source.teamId) ?? []
    sourceIds.push(source.id)
    sourcesByTeam.set(source.teamId, sourceIds)
  }
  const currentUsersByTeam = new Map(await Promise.all([...sourcesByTeam.keys()].map(async (teamId) => {
    const people = await listDomainBackendTeamPeople(prisma, {
      organizationId: tenant.organizationId, teamId,
    }, rosterDeps)
    return [teamId, new Set(people.map(({ userId }) => userId))] as const
  })))

  let touched = 0
  for (const link of links) {
    const linkedUserId = link.userId
    const sourceIds = linkedUserId
      ? sources.filter((source) => source.teamId
        && currentUsersByTeam.get(source.teamId)?.has(linkedUserId)).map(({ id }) => id)
      : sources.map(({ id }) => id)
    if (sourceIds.length === 0) continue
    await reattributeComments(prisma, sourceIds, link)
    const rows = await prisma.taskExternalLink.findMany({
      where: { sourceId: { in: sourceIds }, remoteAssigneeExternalId: link.externalUserId },
      select: { id: true, taskId: true },
      orderBy: { taskId: 'asc' },
    })
    if (rows.length === 0) continue
    const resolved = Boolean(link.userId || link.agentId)
    await prisma.$transaction(async (tx) => {
      for (const row of rows) {
        await lockTicketForWork(tx, row.taskId)
        // Assignment and reprojection use the same lock. A mapping still
        // updates provider metadata, but it cannot replace a local worker.
        const current = await tx.taskExternalLink.findUnique({
          where: { id: row.id }, select: { localAgentAssignment: true },
        })
        if (!current || current.localAgentAssignment) continue
        await tx.task.update({
          where: { id: row.taskId },
          data: { assigneeUserId: link.userId, assigneeAgentId: link.agentId },
        })
        await tx.task.updateMany({
          where: { id: row.taskId, status: resolved ? 'inbox' : 'assigned' },
          data: { status: resolved ? 'assigned' : 'inbox' },
        })
      }
    })

    // The upstream name is what the card falls back to, so it is cleared when
    // we know who this is and left alone when the link cannot name anybody.
    if (resolved) {
      await prisma.taskExternalLink.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { remoteAssigneeDisplay: null },
      })
    } else if (link.displayName) {
      await prisma.taskExternalLink.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { remoteAssigneeDisplay: link.displayName },
      })
    }
    touched += rows.length
  }
  return touched
}

/**
 * Re-attribute the imported comments one provider user wrote. A link that names
 * somebody makes them the author and drops the provider's display name; a link
 * that names nobody hands the comments back to the provider's name. A comment
 * written in Nessie never carries an external author id, so it is never moved.
 */
const reattributeComments = async (
  prisma: PrismaClient,
  sourceIds: readonly string[],
  link: IdentityLinkProjection,
): Promise<number> => {
  const where = {
    sourceId: { in: [...sourceIds] },
    externalAuthorExternalId: link.externalUserId,
  }
  if (link.userId || link.agentId) {
    const result = await prisma.taskComment.updateMany({
      where,
      data: {
        authorUserId: link.userId ?? null,
        authorAgentId: link.userId ? null : link.agentId ?? null,
        externalAuthorDisplay: null,
      },
    })
    return result.count
  }
  const result = await prisma.taskComment.updateMany({
    where,
    data: {
      authorUserId: null,
      authorAgentId: null,
      ...(link.displayName ? { externalAuthorDisplay: link.displayName } : {}),
    },
  })
  return result.count
}

/** Every source in the organisation that reads this provider tenant. */
const tenantSources = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
): Promise<{ id: string; projectId: string; teamId: string | null }[]> => {
  const sources = await prisma.boardSource.findMany({
    where: { organizationId: tenant.organizationId, provider: tenant.provider },
    select: {
      id: true,
      projectId: true,
      project: { select: { teamId: true } },
      provider: true,
      container: true,
      connection: { select: { externalTenantId: true } },
    },
  })
  return sources
    .filter((source) => externalTenantKeyFor(source) === tenant.externalTenantKey)
    .map((source) => ({ id: source.id, projectId: source.projectId, teamId: source.project.teamId }))
}

/**
 * Every project that reads this provider tenant. Used by the mapping editor to
 * authorize its durable tenant-wide provider association; downstream human
 * projection still requires current membership in each source's exact team.
 */
export const tenantSourceProjectIds = async (
  prisma: PrismaClient,
  tenant: IdentityTenant,
): Promise<string[]> =>
  [...new Set((await tenantSources(prisma, tenant)).map((source) => source.projectId))]
