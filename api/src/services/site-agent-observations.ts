import { createHash, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { SYSTEM_CURSOR_NAMESPACE } from '@nessie/db'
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

/** A route change replaces the old fence, even when no inference follows it. */
export const recordSiteAgentPage = async (prisma: PrismaClient, input: {
  installationId: string; scope: Scope
  page: Pick<SiteAgentPage, 'instanceId' | 'epoch' | 'routeTemplate'> & Partial<Pick<SiteAgentPage, 'tools'>>
} & ({ snapshot: SiteAgentPage; context: SiteAgentPublicationContext } | { snapshot?: never; context?: never })) => {
  requireSiteAgentRoute(input.page.routeTemplate)
  const now = new Date()
  return prisma.$transaction(async (tx) => {
    await lockSiteAgentSession(tx, input.scope.sessionId)
    const key = { installationId: input.installationId, sessionId: input.scope.sessionId,
      instanceId: input.page.instanceId }
    await tx.siteAgentPageObservation.deleteMany({ where: {
      installationId: input.installationId, sessionId: input.scope.sessionId, expiresAt: { lte: now },
    } })
    const previous = await tx.siteAgentPageObservation.findUnique({
      where: { installationId_sessionId_instanceId: key },
    })
    if (!previous && await tx.siteAgentPageObservation.count({ where: {
      installationId: input.installationId, sessionId: input.scope.sessionId,
    } }) >= MAX_SESSION_INSTANCES) {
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
    const data = {
      id: randomUUID(), ...key, ...input.scope, pageEpoch: input.page.epoch,
      routeTemplate: input.page.routeTemplate, toolNames: input.snapshot?.tools.map((tool) => tool.name) ?? [],
      snapshotHash: input.snapshot ? siteAgentSnapshotHash(input.snapshot, input.context) : '',
      capabilityFingerprint: input.snapshot?.capabilityFingerprint ?? null,
      expiresAt: new Date(now.getTime() + WINDOW_MS),
    }
    return tx.siteAgentPageObservation.upsert({
      where: { installationId_sessionId_instanceId: key }, create: data, update: data,
    })
  })
}

export const requireSiteAgentObservation = async (prisma: Pick<PrismaClient, 'siteAgentPageObservation'>, input: {
  installationId: string; scope: Scope; observationId: string; pageEpoch: string; instanceId: string
}) => {
  const observation = await prisma.siteAgentPageObservation.findFirst({ where: {
    id: input.observationId, installationId: input.installationId, ...input.scope,
    pageEpoch: input.pageEpoch, instanceId: input.instanceId,
    expiresAt: { gt: new Date() }, snapshotHash: { not: '' },
  } })
  if (!observation) throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED',
    'The page changed. Read it again before continuing.')
  return observation
}
