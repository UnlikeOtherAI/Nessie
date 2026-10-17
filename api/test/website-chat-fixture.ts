import { randomUUID } from 'node:crypto'
import type test from 'node:test'
import type { ModelConfig } from '@nessie/config'
import type { LedgerIdentityService } from '@nessie/runtime'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import cors from '@fastify/cors'
import { Prisma, PrismaClient } from '@prisma/client'
import Fastify, { type FastifyInstance, type InjectOptions, type LightMyRequestResponse } from 'fastify'
import {
  WebsiteChatAppearanceSchema,
  WebsiteChatConversationSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  type WebsiteChatConversation,
  type WebsiteChatIntake,
  type WebsiteChatLimits,
} from '@nessie/schemas'

import { createLifecycleState } from '../src/lifecycle.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createCorsOriginChecker } from '../src/lib/server-origin-policy.js'
import { registerWebsiteChatPublicRoutes, type WebsiteChatPublicDeps } from '../src/routes/website-chat-public.js'
import { RateLimiter } from '../src/services/rate-limit.js'

/**
 * One team with a website chat on `www.acme.test`, `*.shop.acme.test` and
 * `localhost`, served the way the API serves it: the API-wide CORS plugin with
 * the admin's own origin, the API's error envelope, and the public routes. A
 * manager holds the channel and is the widget's CRM identity, and a responder
 * was just seen (unless `present: false`); nothing leaves the process (the
 * realtime hub keeps what it is handed).
 */

export const PAGE = 'https://www.acme.test'
/** The admin's origin: admitted by the API-wide policy, and no website of the widget's. */
export const ADMIN_ORIGIN = 'https://app.nessie.test'
const BASE_DOMAIN = 'nessie.test'

type Published = { scopes: unknown[]; event: string; data: unknown }

type BoundIdentityView = {
  organizationId: string
  externalOrgId: string
  teams: ReadonlyMap<string, string>
}

/** Emulates canonical bound references in memory; the fixture database stays genuinely local. */
export const withBoundIdentityView = (prisma: PrismaClient, view: BoundIdentityView): PrismaClient => {
  function wrap(client: PrismaClient): PrismaClient
  function wrap(client: Prisma.TransactionClient): Prisma.TransactionClient
  function wrap(client: PrismaClient | Prisma.TransactionClient): PrismaClient | Prisma.TransactionClient {
    return new Proxy(client, {
      get(target, property) {
        if (property === '$transaction') return (
          operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
        ) => {
          if (!('$transaction' in target)) throw new Error('A transaction cannot start from a transaction client.')
          return target.$transaction((tx) => operation(wrap(tx)), options)
        }
        if (property === 'organization') return overlayDelegate(target.organization, {
          findUnique: async (args: Prisma.OrganizationFindUniqueArgs) => {
            const row = await target.organization.findUnique(args)
            return args.where.id === view.organizationId && row
              ? { ...row, externalOrgId: view.externalOrgId }
              : row
          },
        })
        if (property === 'team') return overlayDelegate(target.team, {
          findFirst: async (args: Prisma.TeamFindFirstArgs) => {
            if (!args.where) return target.team.findFirst(args)
            const row = await target.team.findFirst(args)
            const id = args.where.id
            const externalTeamId = typeof id === 'string' ? view.teams.get(id) : undefined
            return row && externalTeamId ? { ...row, externalOrgId: view.externalOrgId, externalTeamId } : row
          },
          findUnique: async (args: Prisma.TeamFindUniqueArgs) => {
            const row = await target.team.findUnique(args)
            const id = args.where.id
            const externalTeamId = typeof id === 'string' ? view.teams.get(id) : undefined
            return row && externalTeamId ? { ...row, externalOrgId: view.externalOrgId, externalTeamId } : row
          },
          findMany: async (args: Prisma.TeamFindManyArgs) => {
            const where = args.where
            if (!where) return []
            const externalOrgId = where?.externalOrgId
            const project = where?.project
            if (externalOrgId !== view.externalOrgId || !project || !('organizationId' in project)
              || project.organizationId !== view.organizationId) return []
            const requestedExternalTeamIds = where.OR?.flatMap((condition) => {
              const filter = condition.externalTeamId
              return typeof filter === 'object' && filter !== null && 'in' in filter
                && Array.isArray(filter.in)
                ? filter.in.filter((id): id is string => typeof id === 'string')
                : []
            }) ?? []
            const organizationWideFilter = where.OR?.some((condition) =>
              'organizationWide' in condition && condition.organizationWide === true
                && condition.systemManaged === false,
            ) ?? false
            const rows = await target.team.findMany({
              where: { project: { organizationId: view.organizationId } },
              select: { id: true, organizationWide: true, systemManaged: true },
            })
            return rows.filter((row) => {
              const externalTeamId = view.teams.get(row.id)
              return (externalTeamId !== undefined && requestedExternalTeamIds.includes(externalTeamId))
                || (organizationWideFilter && row.organizationWide && !row.systemManaged)
            }).map((row) => ({ id: row.id }))
          },
        })
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
  const overlayDelegate = <T extends object>(delegate: T, overrides: Record<string, unknown>): T =>
    new Proxy(delegate, {
      get(target, property) {
        const override = overrides[String(property)]
        if (typeof override === 'function') return override
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  return wrap(prisma)
}

export type WebsiteChatWorld = Awaited<ReturnType<typeof websiteChatWorld>>

export const websiteChatWorld = async (
  t: test.TestContext,
  options: {
    intake?: Partial<WebsiteChatIntake>
    limits?: Partial<WebsiteChatLimits>
    /** Whether the responder was just seen, so the chat is `live` without an agent. Yes by default. */
    present?: boolean
    /** Other routes the API serves beside the family, registered first. */
    beside?: (app: FastifyInstance) => void
    /** The replica's open events waits, when a test bounds them itself. */
    heldPolls?: WebsiteChatPublicDeps['heldPolls']
    welcomeTranslation?: WebsiteChatPublicDeps['welcomeTranslation']
    modelConfig?: ModelConfig
    ledgerIdentity?: LedgerIdentityService | null
    /** Simulate bound authority references in memory over the fixture's local database rows. */
    uoaBound?: {
      externalOrgId: string
      publisherSubject: string
      activeTeamExternalId: string
      tokenVersion: number
      authorityDeps: ResolveLiveEntitlementsDeps
    }
  } = {},
) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = (name: string) => prisma.user.create({
    data: {
      email: `website-chat-${name.split(' ')[0]!.toLowerCase()}-${suffix}@example.test`,
      displayName: name,
    },
    })
  }
  const [manager, responder] = await Promise.all([
    user('Marta Nováková'), user('Rui Costa'),
  ])
  const organization = await prisma.organization.create({ data: {
    name: `Website chat ${suffix}`,
  } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Clients' } })
  const team = await prisma.team.create({ data: {
    projectId: project.id,
    name: 'Acme support',
  } })
  let activeTeamExternalId: string | null = null
  let activeTeamId: string | null = null
  let authorityPrisma = prisma
  if (options.uoaBound) {
    activeTeamExternalId = options.uoaBound.activeTeamExternalId
    const activeProject = await prisma.project.create({ data: {
      organizationId: organization.id, name: 'Active team test project',
    } })
    const activeTeam = await prisma.team.create({ data: {
      projectId: activeProject.id, name: 'Active team test target',
    } })
    activeTeamId = activeTeam.id
    authorityPrisma = withBoundIdentityView(prisma, {
      organizationId: organization.id,
      externalOrgId: options.uoaBound.externalOrgId,
      teams: new Map([
        [team.id, `uoa-team-target-${suffix}`],
        [activeTeam.id, options.uoaBound.activeTeamExternalId],
      ]),
    })
    for (const productSlug of ['nessie', 'deep-water']) {
      await prisma.productAccountLink.create({ data: {
        organizationId: organization.id, userId: manager.id, productSlug,
        activeOrgId: options.uoaBound.externalOrgId,
        activeTeamId: activeTeamExternalId,
        uoaSub: options.uoaBound.publisherSubject,
        uoaTokenVersion: options.uoaBound.tokenVersion,
        status: 'linked',
      } })
    }
  } else {
    await prisma.organizationMember.createMany({ data: [manager, responder].map((row) => ({
      organizationId: organization.id, userId: row.id, role: 'member' as const,
    })) })
    await prisma.teamMember.createMany({ data: [manager, responder].map((row) => ({
      teamId: team.id, userId: row.id,
    })) })
  }
  const key = `wc_${suffix.replace(/-/g, '').slice(0, 24)}`
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: organization.id, teamId: team.id, provider: 'web', label: 'Website',
    externalAccountId: key, address: 'www.acme.test', status: 'active',
  } })
  await prisma.commsWebsiteChatWidget.create({ data: {
    endpointId: endpoint.id, organizationId: organization.id, teamId: team.id, key,
    appearance: WebsiteChatAppearanceSchema.parse({}),
    intake: WebsiteChatIntakeSchema.parse(options.intake ?? {}),
    limits: WebsiteChatLimitsSchema.parse({
      allowedDomains: ['www.acme.test', '*.shop.acme.test', 'localhost'], ...options.limits,
    }),
    crmIdentityUserId: manager.id,
    welcomePublisherUserId: manager.id,
  } })
  await prisma.commsEndpointGrant.createMany({ data: [
    { endpointId: endpoint.id, userId: manager.id, role: 'manager' as const, grantedByUserId: manager.id },
    { endpointId: endpoint.id, userId: responder.id, role: 'responder' as const, grantedByUserId: manager.id },
  ] })
  if (options.present ?? true) {
    await prisma.userPresence.create({
      data: { userId: responder.id, organizationId: organization.id, lastSeenAt: new Date() },
    })
  }

  const published: Published[] = []
  const lifecycle = createLifecycleState()
  const app = Fastify()
  // As `buildApp` registers it: the admin-origin policy for every route that does not answer CORS itself.
  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    origin: createCorsOriginChecker({
      allowedOrigins: new Set([ADMIN_ORIGIN]), mode: 'hosted', teamHostBaseDomain: BASE_DOMAIN,
    }),
  })
  registerApiErrorHandler(app)
  options.beside?.(app)
  const deps: WebsiteChatPublicDeps = {
    prisma: authorityPrisma,
    lifecycle,
    rateLimiter: new RateLimiter(prisma),
    ...(options.heldPolls ? { heldPolls: options.heldPolls } : {}),
    ...(options.welcomeTranslation ? { welcomeTranslation: options.welcomeTranslation } : {}),
    ...(options.modelConfig ? { modelConfig: options.modelConfig } : {}),
    ...(options.ledgerIdentity ? { ledgerIdentity: options.ledgerIdentity } : {}),
    ...(options.uoaBound ? { welcomeTranslation: {
      ...options.welcomeTranslation,
      authorityDeps: options.uoaBound.authorityDeps,
    } } : {}),
    realtimeHub: {
      publishWs: async (scopes, input) => {
        published.push({ scopes, event: input.event, data: input.data })
        return { type: 'event' as const, event: input.event, data: input.data, ts: new Date().toISOString() }
      },
    },
  }
  registerWebsiteChatPublicRoutes(app, deps)
  await app.ready()

  const base = `/api/widget/v1/${key}`
  const call = (
    method: 'GET' | 'POST' | 'OPTIONS',
    path: string,
    init: {
      origin?: string | null; token?: string; payload?: unknown; headers?: Record<string, string>; ip?: string
    } = {},
  ): Promise<LightMyRequestResponse> => {
    const headers: Record<string, string> = { ...init.headers }
    const origin = init.origin === undefined ? PAGE : init.origin
    if (origin !== null) headers.origin = origin
    if (init.token) headers.authorization = `Bearer ${init.token}`
    const request: InjectOptions = { method, url: `${base}${path}`, headers, remoteAddress: init.ip ?? '198.51.100.7' }
    if (init.payload !== undefined) request.payload = init.payload as InjectOptions['payload']
    return app.inject(request)
  }

  let visitors = 0
  /** A first message from a new browser (or `visitorId`'s), with what the default form asks. */
  const start = async (input: Record<string, unknown> = {}, ip?: string) => {
    visitors += 1
    const response = await call('POST', '/conversations', {
      ip,
      payload: {
        visitorId: `visitor-${suffix}-${visitors}`, pageUrl: `${PAGE}/pricing`, language: 'cs',
        message: 'Dobrý den, máte otevřeno v sobotu?', ...input,
      },
    })
    return {
      response,
      conversation: response.statusCode === 201 ? WebsiteChatConversationSchema.parse(response.json()) : null,
    }
  }
  const started = async (input: Record<string, unknown> = {}): Promise<WebsiteChatConversation> => {
    const { response, conversation } = await start(input)
    if (!conversation) throw new Error(`start failed: ${response.statusCode} ${response.body}`)
    return conversation
  }

  const conversationIds = async () => (await prisma.commsConversation.findMany({
    where: { organizationId: organization.id }, select: { id: true },
  })).map((row) => row.id)
  /** Jobs this world queued, by what their payload names. */
  const jobs = async (topic: string) => {
    const ids = await conversationIds()
    if (ids.length === 0) return []
    return prisma.queueJob.findMany({
      where: { topic, OR: ids.map((id) => ({ payload: { path: ['conversationId'], equals: id } })) },
      select: { payload: true, idempotencyKey: true },
    })
  }

  t.after(async () => {
    await app.close()
    const ids = await conversationIds()
    const messageIds = (await prisma.commsMessage.findMany({
      where: { conversationId: { in: ids } }, select: { id: true },
    })).map((row) => row.id)
    for (const id of [...ids, ...messageIds]) {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs WHERE payload->>'conversationId' = ${id} OR payload->>'messageId' = ${id}
      `)
    }
    await prisma.commsWebsiteChatEvent.deleteMany({ where: { conversationId: { in: ids } } })
    await prisma.commsMessage.deleteMany({ where: { conversationId: { in: ids } } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [manager.id, responder.id] } } })
    await prisma.$disconnect()
  })

  return {
    prisma, authorityPrisma, app, key, base, published, lifecycle,
    organizationId: organization.id, teamId: team.id, endpointId: endpoint.id,
    manager, responder, activeTeamId, activeTeamExternalId, teamExternalId: options.uoaBound
      ? `uoa-team-target-${suffix}` : team.externalTeamId,
    call, start, started, jobs,
  }
}
