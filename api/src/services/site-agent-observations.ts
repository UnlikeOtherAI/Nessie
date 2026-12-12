import { createHash, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND, SYSTEM_CURSOR_NAMESPACE } from '@nessie/db'
import { SITE_AGENT_ROUTE_TEMPLATES, type SiteAgentPage, type SiteAgentPublicationContext } from '@nessie/schemas'

import { requireSiteAgentScope, SiteAgentError } from './site-agent-authority.js'

type Scope = ReturnType<typeof requireSiteAgentScope>
const ROUTES = new Set<string>(SITE_AGENT_ROUTE_TEMPLATES)
const WINDOW_MS = 10 * 60_000
const MAX_TURNS = 60
const MAX_SESSION_INSTANCES = 16
export const siteAgentSnapshotHash = (page: SiteAgentPage, context: SiteAgentPublicationContext): string =>
  createHash('sha256').update(JSON.stringify({ page, context })).digest('hex')

export const requireSiteAgentRoute = (route: string): void => {
  if (!ROUTES.has(route)) {
    throw new SiteAgentError('SITE_AGENT_ROUTE_UNSUPPORTED', 'This page is not available to the site agent.')
  }
}

export const lockSiteAgentSession = async (tx: Prisma.TransactionClient, sessionId: string): Promise<void> => {
  await tx.$queryRaw`
    SELECT 1
    FROM (
      SELECT pg_advisory_xact_lock(hashtext(${`site-agent:${sessionId}`}))
    ) AS acquired
  `
}

/** The caller holds the session lock; opening another tab cannot renew paid work. */
export const consumeSiteAgentQuota = async (tx: Prisma.TransactionClient, input: {
  installationId: string; sessionId: string
}): Promise<void> => {
  const now = new Date()
  const key = {
    namespace: SYSTEM_CURSOR_NAMESPACE.SITE_AGENT_SESSION_QUOTA,
    scopeKey: `${input.installationId}:${input.sessionId}`,
  }
  const previous = await tx.systemCursor.findUnique({ where: { namespace_scopeKey: key } })
  const withinWindow = previous && previous.timestampValue && previous.timestampValue > now
  const turns = (withinWindow ? Number(previous.valueBigInt ?? 0n) : 0) + 1
  if (turns > MAX_TURNS) throw new SiteAgentError('SITE_AGENT_RATE_LIMIT', 'Please wait before asking again.')
  const expiresAt = withinWindow ? previous.timestampValue! : new Date(now.getTime() + WINDOW_MS)
  await tx.systemCursor.upsert({
    where: { namespace_scopeKey: key },
    create: { ...key, groupKey: input.installationId, valueBigInt: BigInt(turns), timestampValue: expiresAt },
    update: { valueBigInt: BigInt(turns), timestampValue: expiresAt },
  })
}

type SiteAgentObservationRecord = {
  id: string
  installationId: string
  sessionId: string
  instanceId: string
  organizationId: string
  teamId: string
  userId: string | null
  tokenVersion: number | null
  externalSubjectRef: string | null
  pageEpoch: string
  routeTemplate: string
  snapshotHash: string
  capabilityFingerprint: string | null
  toolNames: string[]
  expiresAt: Date
}

const observationLookupKey = (installationId: string, sessionId: string, instanceId: string): string =>
  `${installationId}:${sessionId}:${instanceId}`

const parseObservationRow = (row: {
  subjectId: string | null
  organizationId: string | null
  userId: string | null
  expiresAt: Date
  payload: Prisma.JsonValue
}): SiteAgentObservationRecord | null => {
  if (!row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) return null
  const p = row.payload as Record<string, unknown>
  if (typeof p.id !== 'string' || typeof p.sessionId !== 'string' || typeof p.instanceId !== 'string'
    || typeof p.teamId !== 'string' || typeof p.pageEpoch !== 'string' || typeof p.routeTemplate !== 'string'
    || !row.subjectId || !row.organizationId) return null
  return {
    id: p.id,
    installationId: row.subjectId,
    sessionId: p.sessionId,
    instanceId: p.instanceId,
    organizationId: row.organizationId,
    teamId: p.teamId,
    userId: row.userId,
    tokenVersion: typeof p.tokenVersion === 'number' ? p.tokenVersion : null,
    externalSubjectRef: typeof p.externalSubjectRef === 'string' ? p.externalSubjectRef : null,
    pageEpoch: p.pageEpoch,
    routeTemplate: p.routeTemplate,
    snapshotHash: typeof p.snapshotHash === 'string' ? p.snapshotHash : '',
    capabilityFingerprint: typeof p.capabilityFingerprint === 'string' ? p.capabilityFingerprint : null,
    toolNames: Array.isArray(p.toolNames) ? p.toolNames.filter((t): t is string => typeof t === 'string') : [],
    expiresAt: row.expiresAt,
  }
}

/** A route change replaces the old fence, even when no inference follows it. */
export const recordSiteAgentPage = async (prisma: PrismaClient, input: {
  installationId: string; scope: Scope
  page: Pick<SiteAgentPage, 'instanceId' | 'epoch' | 'routeTemplate'> & Partial<Pick<SiteAgentPage, 'tools'>>
} & ({ snapshot: SiteAgentPage; context: SiteAgentPublicationContext } | { snapshot?: never; context?: never })): Promise<SiteAgentObservationRecord> => {
  requireSiteAgentRoute(input.page.routeTemplate)
  const now = new Date()
  return prisma.$transaction(async (tx) => {
    await lockSiteAgentSession(tx, input.scope.sessionId)
    const sessionPrefix = `${input.installationId}:${input.scope.sessionId}:`
    const lookupKey = observationLookupKey(input.installationId, input.scope.sessionId, input.page.instanceId)
    await tx.ephemeralAuthToken.deleteMany({
      where: {
        kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION,
        subjectId: input.installationId,
        lookupKey: { startsWith: sessionPrefix },
        expiresAt: { lte: now },
      },
    })
    const previousRow = await tx.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION, lookupKey } },
    })
    const previous = previousRow ? parseObservationRow(previousRow) : null
    if (!previous && await tx.ephemeralAuthToken.count({
      where: {
        kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION,
        subjectId: input.installationId,
        lookupKey: { startsWith: sessionPrefix },
      },
    }) >= MAX_SESSION_INSTANCES) {
      throw new SiteAgentError('SITE_AGENT_RATE_LIMIT',
        'Too many active site agent pages. Please wait before opening another.')
    }
    if (input.snapshot && previous && (previous.pageEpoch !== input.page.epoch
      || previous.routeTemplate !== input.page.routeTemplate
      || previous.organizationId !== input.scope.organizationId || previous.teamId !== input.scope.teamId
      || previous.userId !== input.scope.userId || previous.tokenVersion !== input.scope.tokenVersion
      || previous.externalSubjectRef !== input.scope.externalSubjectRef)) {
      throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'The page changed. Read it again before continuing.')
    }
    if (input.snapshot) await consumeSiteAgentQuota(tx, {
      installationId: input.installationId, sessionId: input.scope.sessionId,
    })
    const observation: SiteAgentObservationRecord = {
      id: randomUUID(),
      installationId: input.installationId,
      sessionId: input.scope.sessionId,
      instanceId: input.page.instanceId,
      organizationId: input.scope.organizationId,
      teamId: input.scope.teamId,
      userId: input.scope.userId,
      tokenVersion: input.scope.tokenVersion,
      externalSubjectRef: input.scope.externalSubjectRef,
      pageEpoch: input.page.epoch,
      routeTemplate: input.page.routeTemplate,
      toolNames: input.snapshot?.tools.map((tool) => tool.name) ?? [],
      snapshotHash: input.snapshot ? siteAgentSnapshotHash(input.snapshot, input.context) : '',
      capabilityFingerprint: input.snapshot?.capabilityFingerprint ?? null,
      expiresAt: new Date(now.getTime() + WINDOW_MS),
    }
    const payload = {
      id: observation.id,
      sessionId: observation.sessionId,
      instanceId: observation.instanceId,
      teamId: observation.teamId,
      tokenVersion: observation.tokenVersion,
      externalSubjectRef: observation.externalSubjectRef,
      pageEpoch: observation.pageEpoch,
      routeTemplate: observation.routeTemplate,
      snapshotHash: observation.snapshotHash,
      capabilityFingerprint: observation.capabilityFingerprint,
      toolNames: observation.toolNames,
    }
    await tx.ephemeralAuthToken.upsert({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION, lookupKey } },
      create: {
        kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION,
        lookupKey,
        subjectId: input.installationId,
        organizationId: observation.organizationId,
        userId: observation.userId,
        payload,
        expiresAt: observation.expiresAt,
      },
      update: {
        subjectId: input.installationId,
        organizationId: observation.organizationId,
        userId: observation.userId,
        payload,
        expiresAt: observation.expiresAt,
      },
    })
    return observation
  })
}

export const requireSiteAgentObservation = async (prisma: Pick<PrismaClient, 'ephemeralAuthToken'>, input: {
  installationId: string; scope: Scope; observationId: string; pageEpoch: string; instanceId: string
}): Promise<SiteAgentObservationRecord> => {
  const lookupKey = observationLookupKey(input.installationId, input.scope.sessionId, input.instanceId)
  const row = await prisma.ephemeralAuthToken.findUnique({
    where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_PAGE_OBSERVATION, lookupKey } },
  })
  const observation = row ? parseObservationRow(row) : null
  if (!observation
    || observation.id !== input.observationId
    || observation.installationId !== input.installationId
    || observation.organizationId !== input.scope.organizationId
    || observation.teamId !== input.scope.teamId
    || observation.userId !== input.scope.userId
    || observation.tokenVersion !== input.scope.tokenVersion
    || observation.externalSubjectRef !== input.scope.externalSubjectRef
    || observation.pageEpoch !== input.pageEpoch
    || observation.instanceId !== input.instanceId
    || observation.expiresAt <= new Date()
    || observation.snapshotHash === '') {
    throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED',
      'The page changed. Read it again before continuing.')
  }
  return observation
}
