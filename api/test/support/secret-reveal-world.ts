import { randomUUID } from 'node:crypto'

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createTeamEnvironmentInTransaction, writeMemberSupervision } from '@nessie/team-admin'

import { hashPassword } from '../../src/auth/password.js'
import { sendApiError } from '../../src/lib/api.js'
import { registerApiErrorReporting } from '../../src/lib/error-reporting.js'
import { registerSupervisedMemberHook } from '../../src/lib/supervised-member-hook.js'
import { registerSecretRoutes } from '../../src/routes/secrets.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createRateLimiter } from '../../src/services/rate-limit.js'
import { createLocalMemorySecretVault, type SecretVault } from '../../src/services/secret-vault.js'

/**
 * A local (unbound) install with two teams, for the secret reveal and edit
 * tests (docs/testing/focused-gates/family-safe-secrets.md). Team A has a
 * protected project (a family's parents' project, or any admin-only project)
 * with a grown-up let in; an ordinary member who is not; a supervised child;
 * and a member with no password; and a public project (Holiday) that the
 * grown-up, the member and the child belong to. Team B is another team of the
 * same organisation. Everyone but `passwordless` signs in with a password.
 */
export const PASSWORD = 'correct horse battery staple'

export const makeRevealWorld = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `reveal-${suffix}` } })
  const teamA = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    name: 'Team A', organizationId: organization.id,
  }))
  const teamB = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    name: 'Team B', organizationId: organization.id,
  }))
  const passwordHash = await hashPassword(PASSWORD)
  const person = async (name: string, role: 'owner' | 'member', options: { password?: boolean } = {}) => {
    const user = await prisma.user.create({ data: {
      displayName: name, email: `${name}-${suffix}@example.test`,
      ...(options.password === false ? {} : { passwordHash }),
    } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role, userId: user.id } })
    for (const team of [teamA, teamB]) {
      await prisma.teamMember.create({ data: { role: role === 'owner' ? 'admin' : 'member', teamId: team.teamId,
        userId: user.id } })
    }
    return user.id
  }
  const owner = await person('owner', 'owner')
  const grownUp = await person('grownup', 'member')
  const member = await person('member', 'member')
  const child = await person('child', 'member')
  const passwordless = await person('passwordless', 'member', { password: false })
  const parents = await prisma.project.create({ data: {
    name: 'Parents', organizationId: organization.id, teamId: teamA.teamId, visibility: 'protected',
  } })
  const otherTeamProject = await prisma.project.create({ data: {
    name: 'B project', organizationId: organization.id, teamId: teamB.teamId,
  } })
  await prisma.projectMember.create({ data: { projectId: parents.id, role: 'member', userId: grownUp } })
  // An ordinary (public) project the grown-up, the member and the child all belong to.
  const holiday = await prisma.project.create({ data: {
    name: 'Holiday', organizationId: organization.id, teamId: teamA.teamId, visibility: 'public',
  } })
  for (const userId of [grownUp, member, child]) {
    await prisma.projectMember.create({ data: { projectId: holiday.id, role: 'member', userId } })
  }
  await writeMemberSupervision(prisma, {
    ageBand: '8-9', organizationId: organization.id, supervised: true, teamId: teamA.teamId,
    updatedByUserId: owner, userId: child,
  })
  return {
    child, grownUp, member, organizationId: organization.id, otherTeamProjectId: otherTeamProject.id, owner,
    parentsProjectId: parents.id, passwordless, publicProjectId: holiday.id, teamA: teamA.teamId, teamB: teamB.teamId,
    homeProjectA: teamA.projectId,
  }
}
export type RevealWorld = Awaited<ReturnType<typeof makeRevealWorld>>

type Caller = {
  userId: string
  teamId?: string
  sessionId?: string
  /** What the auth layer says the request came in on; absent is a non-session credential. */
  authenticatedWith?: 'session'
  /** Change the admitted actor after admission, as another credential's verifier would set it. */
  mutate?: (actor: AuthorizedActionContext) => AuthorizedActionContext
}

/** The secret routes as the server wires them, acting as whoever `as` names, with a memory vault. */
export const revealApp = (prisma: PrismaClient, world: RevealWorld, options: {
  supervisedHook?: boolean
  revealsPerWindow?: number
  vault?: SecretVault
  /** A Fastify logger option, to read what the server logs. */
  logger?: unknown
  realtimeHub?: unknown
  /** Report every 4xx and 5xx as the server does (`registerApiErrorReporting`). */
  errorReporting?: boolean
} = {}) => {
  const admission = createUoaHumanAdmission(prisma)
  const vault = options.vault ?? createLocalMemorySecretVault()
  let caller: Caller = { userId: world.owner }
  const app: FastifyInstance = Fastify({ logger: (options.logger ?? false) as never })
  app.decorateRequest('actorContext', null)
  app.addHook('preHandler', async (request) => {
    const source: AuthorizedActionContext = {
      actionContext: { requestId: randomUUID(), sessionId: caller.sessionId ?? `session-${caller.userId}` },
      actor: { actorId: caller.userId, actorType: 'user', roles: [caller.userId === world.owner ? 'owner' : 'member'] },
      tenant: { organizationId: world.organizationId, teamId: caller.teamId ?? world.teamA },
    } as AuthorizedActionContext
    const prepared = await prepareActorHumanAuthority(admission, source, { fresh: true })
    const admitted = prepared.actorContext ?? null
    request.actorContext = admitted && caller.mutate ? caller.mutate(admitted) : admitted
    if (caller.authenticatedWith === 'session') request.authenticatedWith = 'session'
  })
  if (options.errorReporting) registerApiErrorReporting(app)
  if (options.supervisedHook !== false) registerSupervisedMemberHook(app, prisma)
  const rule = (max: number) => ({ max, windowMs: 10 * 60_000 })
  registerSecretRoutes(app, {
    config: { api: { rateLimit: { secretRevealAccount: rule(options.revealsPerWindow ?? 30),
      stepUpAccount: rule(1_000), stepUpIp: rule(1_000) } } },
    prisma,
    rateLimiter: createRateLimiter(prisma),
    ...(options.realtimeHub ? { realtimeHub: options.realtimeHub } : {}),
    requireActorContext: (request: FastifyRequest, reply: FastifyReply) => {
      if (request.actorContext) return request.actorContext
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return null
    },
    secretVault: () => vault,
  } as unknown as RouteDeps)
  return {
    app,
    vault,
    /** Act as this person, in their own session unless told otherwise. */
    as: (userId: string, rest: Omit<Caller, 'userId'> = {}) => {
      caller = { authenticatedWith: 'session', ...rest, userId }
      return app
    },
  }
}

export const json = (response: { body: string }) => JSON.parse(response.body) as {
  data?: Record<string, unknown> & { value?: string }
  error?: { code: string; details?: { method?: string } }
}
