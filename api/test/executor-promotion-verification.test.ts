import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'

import type { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema, ExecutorWorkspacePromotionReviewSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'

import { requireFreshExecutorVerification } from '../src/routes/executor-fresh-verification.js'
import { registerExecutorSsoVerificationRoutes } from '../src/routes/executor-sso-verification.js'
import { registerExecutorWorkspacePromotionRoutes } from '../src/routes/executor-workspace-promotions.js'
import { hashExecutorContinuationValue } from '../../packages/executor-manage/src/executor-continuation-security.js'
import { originatingRunWhere } from '../../packages/executor-manage/src/executor-workspace-reviews.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Applying a reviewed draft for a person whose sign-in has no password: the same emailed code a
 * computer access change uses, bound to this one promotion. A person with a password still has to
 * give it, and a code never stands in for it.
 */

const CODE = '123456'
const TOKEN = 'a'.repeat(43)
const userId = randomUUID()
const organizationId = randomUUID()
const promotionId = randomUUID()
const executorId = randomUUID()
const identity = { organizationId: randomUUID(), subject: 'person@uoa', teamId: randomUUID(), tokenVersion: 3 }

const environment = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'fixture',
  UOA_CONFIG_JWT_KID: 'test',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  ).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/config',
  UOA_DOMAIN: 'nessie.test',
}

type Call = { actionDigest: string; code?: string; description?: string; path: string }

const draftTeamId = randomUUID()

const world = (t: TestContext, options: { passwordHash?: string; signedInWithUoa?: boolean; teamId?: string } = {}) => {
  const saved = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]))
  Object.assign(process.env, environment)
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const continuation = {
    actorUserId: userId,
    confirmationTokenHash: hashExecutorContinuationValue(TOKEN),
    executorId,
    expiresAt: new Date(Date.now() + 60_000),
    id: promotionId,
    revisions: {
      agentId: randomUUID(), authorizationRevision: 1, changeCount: 2, manifestDigest: `sha256:${'a'.repeat(64)}`,
      reviewCommandId: randomUUID(), reviewResultDigest: `sha256:${'b'.repeat(64)}`, runId: randomUUID(),
    },
    status: 'pending',
    subject: 'invocation',
    subjectDigest: 'exact-draft',
    verificationChallengeId: randomUUID(),
  }
  const prisma: PrismaClient = {
    executor: { findUnique: async () => ({ label: 'Studio Mac' }) },
    executorContinuation: {
      findFirst: async ({ where }: { where: { id: string; subject: string } }) =>
        where.id === promotionId && where.subject === 'invocation' ? continuation : null,
      findUnique: async ({ where }: { where: { id: string } }) => (where.id === promotionId ? continuation : null),
    },
    productAccountLink: {
      findUnique: async () => ({
        activeOrgId: identity.organizationId, status: 'linked', uoaSub: identity.subject,
        uoaTokenVersion: identity.tokenVersion,
      }),
    },
    // The draft's run is found only under the team predicate of the team it belongs to.
    run: {
      findFirst: async ({ where }: { where: unknown }) =>
        (isDeepStrictEqual(where, {
          id: continuation.revisions.runId,
          ...originatingRunWhere(
            { tenant: { organizationId, teamId: draftTeamId } } as AuthorizedActionContext, userId,
          ),
        }) ? { id: continuation.revisions.runId } : null),
    },
    user: { findUnique: async () => ({ passwordHash: options.passwordHash ?? null }) },
    $transaction: async (work: (tx: PrismaClient) => Promise<unknown>) => work(prisma),
  } as unknown as PrismaClient
  const calls: Call[] = []
  const issued = new Map<string, string>()
  const transport = {
    fetchImpl: async (url: URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Omit<Call, 'path'> & { challengeId?: string }
      calls.push({ ...body, path: url.pathname })
      if (url.pathname.endsWith('/start')) {
        const challengeId = randomUUID()
        issued.set(challengeId, body.actionDigest)
        return new Response(JSON.stringify({
          challengeId, expiresAt: new Date(Date.now() + 60_000).toISOString(), twoFactorRequired: false,
        }), { status: 200 })
      }
      return issued.get(body.challengeId ?? '') === body.actionDigest && body.code === CODE
        ? new Response(JSON.stringify({ actionDigest: body.actionDigest, verified: true }), { status: 200 })
        : new Response('{}', { status: 403 })
    },
    resolveHost: async () => ['93.184.216.34'],
  }
  const actorContext = AuthorizedActionContextSchema.parse({
    actionContext: {
      requestId: randomUUID(), ...(options.signedInWithUoa === false ? {} : { uoaIdentity: identity }),
    },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId: options.teamId ?? draftTeamId },
  })
  const deps = {
    config: { api: { rateLimit: {} } },
    encryptionKeyRing: 'fixture',
    executorAuthorityTransport: transport,
    prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    requireActorContext: () => actorContext,
    requireUserActor: () => true,
  } as unknown as RouteDeps
  const app = Fastify()
  registerExecutorWorkspacePromotionRoutes(app, deps)
  registerExecutorSsoVerificationRoutes(app, deps)
  t.after(() => app.close())
  const path = `/api/v1/executors/executor-workspace-promotions/${promotionId}`
  const startCode = async (): Promise<string> => {
    const started = await app.inject({
      method: 'POST', payload: { confirmationToken: TOKEN }, url: `${path}/verification`,
    })
    assert.equal(started.statusCode, 200, started.body)
    return (started.json() as { data: { challengeId: string } }).data.challengeId
  }
  return { actorContext, app, calls, deps, path, prisma, startCode, transport }
}

test('a person without a password is told a code will be sent, and can read the promotion', async (t) => {
  const { app, path } = world(t)
  const read = await app.inject({ method: 'GET', url: path })
  assert.equal(read.statusCode, 200, read.body)
  const record = ExecutorWorkspacePromotionReviewSchema.parse((read.json() as { data: unknown }).data)
  assert.equal(record.verificationMethod, 'sso_code')
  assert.equal(record.changeCount, 2)
})

test('a password account is asked for its password, and nobody is offered a check that cannot run', async (t) => {
  const password = world(t, { passwordHash: 'stored-factor' })
  const read = await password.app.inject({ method: 'GET', url: password.path })
  assert.equal((read.json() as { data: { verificationMethod: string } }).data.verificationMethod, 'password')
  assert.equal(read.body.includes('stored-factor'), false)

  const none = world(t, { signedInWithUoa: false })
  const unavailable = await none.app.inject({ method: 'GET', url: none.path })
  assert.equal(
    (unavailable.json() as { data: { verificationMethod: string } }).data.verificationMethod, 'unavailable',
  )
})

test('the code names the draft being applied and only the right one confirms it', async (t) => {
  const { actorContext, app, calls, deps, path, prisma, startCode, transport } = world(t)
  const challengeId = await startCode()
  assert.equal(calls[0]?.path, '/auth/action-verification/start')
  assert.equal(calls[0]?.description, 'Apply a reviewed draft to the files on Studio Mac')
  assert.match(calls[0]?.actionDigest ?? '', /^[a-f0-9]{64}$/)

  const wrong = await app.inject({
    method: 'POST',
    payload: { confirmationToken: TOKEN, ssoVerification: { challengeId, code: '000000' } },
    url: `${path}/confirm`,
  })
  assert.equal(wrong.statusCode, 403)
  assert.equal((wrong.json() as { error: { code: string } }).error.code, 'EXECUTOR_VERIFICATION_FAILED')

  const verified = await requireFreshExecutorVerification({
    actorContext,
    currentPassword: undefined,
    prisma,
    rateLimit: deps.config.api.rateLimit,
    rateLimiter: deps.rateLimiter,
    reply: {} as FastifyReply,
    request: { headers: {}, ip: '127.0.0.1' } as unknown as FastifyRequest,
    sso: {
      confirmationToken: TOKEN, continuationId: promotionId, kind: 'workspace_promotion',
      verification: { challengeId, code: CODE },
    },
    transport,
  })
  assert.equal(verified, true)
  assert.equal(new Set(calls.map((call) => call.actionDigest)).size, 1, 'one promotion, one digest')
})

test('confirming without a code is refused for a person who has no password', async (t) => {
  const { app, calls, path } = world(t)
  const refused = await app.inject({
    method: 'POST', payload: { confirmationToken: TOKEN, currentPassword: 'anything' }, url: `${path}/confirm`,
  })
  assert.equal(refused.statusCode, 409)
  assert.equal(
    (refused.json() as { error: { code: string } }).error.code, 'EXECUTOR_FRESH_VERIFICATION_UNAVAILABLE',
  )
  assert.equal(calls.length, 0)
})

test('a code never replaces the password of an account that has one', async (t) => {
  const { app, path, startCode } = world(t, { passwordHash: 'not-a-usable-hash' })
  const challengeId = await startCode()
  const refused = await app.inject({
    method: 'POST',
    payload: { confirmationToken: TOKEN, ssoVerification: { challengeId, code: CODE } },
    url: `${path}/confirm`,
  })
  assert.equal(refused.statusCode, 401)
  assert.equal(
    (refused.json() as { error: { code: string } }).error.code, 'EXECUTOR_FRESH_VERIFICATION_REQUIRED',
  )
})

test('a promotion cannot be verified as an access change, or with another token', async (t) => {
  const { app, calls, path } = world(t)
  const asAccessChange = await app.inject({
    method: 'POST', payload: { confirmationToken: TOKEN },
    url: `/api/v1/executors/executor-access-changes/${promotionId}/verification`,
  })
  assert.equal(asAccessChange.statusCode, 404)
  const wrongToken = await app.inject({
    method: 'POST', payload: { confirmationToken: 'b'.repeat(43) }, url: `${path}/verification`,
  })
  assert.equal(wrongToken.statusCode, 404)
  assert.equal(calls.length, 0, 'nothing is sent for a change this person did not prepare')
})

test('a caller in another team finds no draft to read, verify, confirm or reject', async (t) => {
  const { app, calls, path } = world(t, { teamId: randomUUID() })
  for (const request of [
    { method: 'GET' as const, url: path },
    { method: 'POST' as const, payload: { confirmationToken: TOKEN }, url: `${path}/verification` },
    { method: 'POST' as const, payload: { confirmationToken: TOKEN, currentPassword: 'x' }, url: `${path}/confirm` },
    { method: 'POST' as const, payload: { confirmationToken: TOKEN }, url: `${path}/reject` },
  ]) {
    const response = await app.inject(request)
    assert.equal(response.statusCode, 404, `${request.method} ${request.url}: ${response.body}`)
    assert.equal(
      (response.json() as { error: { code: string } }).error.code, 'EXECUTOR_PROMOTION_NOT_FOUND',
    )
  }
  assert.equal(calls.length, 0, 'no code is sent for a draft of another team')
})
