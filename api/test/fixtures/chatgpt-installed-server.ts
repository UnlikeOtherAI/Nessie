import { randomUUID, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { createServerContext } from '../../src/lib/server-context.js'
import { buildApp } from '../../src/index.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'
import { createInstalledOwnerAccess } from './chatgpt-installed-owner.js'
import { seedDefaultPolicies } from '../../src/services/policy-seed.js'

export const assertInstalledFixtureDatabase = (database: string | undefined): string => {
  if (!database || !new URL(database).pathname.toLowerCase().includes('chatgpt_installed')) {
    throw new Error('An exclusive migrated chatgpt_installed database is required')
  }
  return database
}

export const assertInstalledFixtureResumeId = (value: string | undefined): string | null =>
  value === undefined ? null : z.string().uuid().parse(value)

export const INSTALLED_API_ORIGIN = 'http://127.0.0.1:5864'

/** Real API/DB/embedded worker. Only the deployment provider is a rejecting wire spy. */
export const openInstalledChatgptServer = async () => {
  const database = assertInstalledFixtureDatabase(process.env.DATABASE_URL)
  const resumeId = assertInstalledFixtureResumeId(process.env.NESSIE_INSTALLED_FIXTURE_RESUME_ID)
  const fixtureId = resumeId ?? randomUUID()
  let deploymentCalls = 0
  const wireCalls = new Map<string, number>()
  const forbidden = (kind: string, stack?: string[]) => {
    deploymentCalls++
    wireCalls.set(kind, (wireCalls.get(kind) ?? 0) + 1)
    if (wireCalls.get(kind) === 1) process.stdout.write(`CHATGPT_INSTALLED_FIXTURE ${JSON.stringify({
      operation: 'forbidden-wire', kind, ...(stack ? { stack } : {}),
    })}\n`)
  }
  const spy = createServer((request, response) => {
    const path = request.url?.split('?')[0]
    const known = ['/v1/chat/completions', '/v1/responses', '/v1/embeddings', '/v1/models']
    forbidden(known.includes(path ?? '') ? path! : 'other_provider_endpoint')
    response.writeHead(503, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { code: 'DEPLOYMENT_PROVIDER_FORBIDDEN' } }))
  })
  await new Promise<void>((resolve, reject) => {
    spy.once('error', reject)
    spy.listen(0, '127.0.0.1', resolve)
  })
  const address = spy.address()
  if (!address || typeof address === 'string') throw new Error('Deployment wire spy did not bind')
  const providerOrigin = `http://127.0.0.1:${address.port}`
  const env = { NESSIE_MODE: 'local', NESSIE_DB_URL: database, NESSIE_API_HOST: '127.0.0.1',
    NESSIE_API_PORT: '5864', NESSIE_API_PUBLIC_URL: INSTALLED_API_ORIGIN,
    NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_BASE_URL: `${providerOrigin}/v1`,
    NESSIE_MODEL_API_KEY: 'installed-fixture-rejecting-provider', NESSIE_MODEL_NAME: 'forbidden-deployment-model',
    // This environment contract is comma-separated URLs; empty means no backends.
    NESSIE_MODEL_BACKENDS: '', NESSIE_EMBEDDING_PROVIDER: 'openai',
    NESSIE_EMBEDDING_API_KEY: 'installed-fixture-rejecting-provider',
    NESSIE_EMBEDDING_BASE_URL: `${providerOrigin}/v1`, NESSIE_EMBEDDING_MODEL: 'forbidden-deployment-embedding',
    NESSIE_STORAGE_LOCAL_PATH: join(homedir(), '.nessie', 'testing', 'chatgpt-installed', fixtureId),
    NESSIE_AUTH_SECRET: randomBytes(32).toString('hex') }
  Object.assign(process.env, env)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.origin !== INSTALLED_API_ORIGIN && url.origin !== providerOrigin) {
      // Locations only: no URL, headers, request body or credential contents.
      forbidden('external_fetch', new Error().stack?.split('\n').filter(frame => frame.trim().startsWith('at '))
        .slice(1, 5))
      throw new Error('External deployment request forbidden in installed fixture')
    }
    return originalFetch(input, init)
  }
  let context: ReturnType<typeof createServerContext>
  try { context = createServerContext() } catch (error) {
    globalThis.fetch = originalFetch
    await new Promise<void>(resolve => spy.close(() => resolve()))
    throw error
  }
  const prisma = context.prisma
  let built: Awaited<ReturnType<typeof buildApp>> | undefined
  const close = async () => {
    try { await built?.app.close() } finally {
      try {
        const results = await Promise.allSettled([prisma.$disconnect(),
          new Promise<void>((resolve, reject) => spy.close(error => error ? reject(error) : resolve()))])
        const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : [])
        if (failures.length) throw new AggregateError(failures, 'Installed fixture cleanup failed')
      } finally { globalThis.fetch = originalFetch }
    }
    // Preserve DB/source/accounting evidence; no live rows are canceled, patched or deleted.
  }
  try {
    context.config.storage.localPath = join(homedir(), '.nessie', 'testing', 'chatgpt-installed', fixtureId)
    const scope = await prisma.$transaction(async tx => {
      const organizations = await tx.organization.findMany({ select: { id: true, name: true }, take: 2 })
      if (resumeId) {
        if (organizations.length !== 1 || organizations[0]!.name !== `Installed ChatGPT ${resumeId}`) {
          throw new Error('Resume does not match this exclusive installed fixture')
        }
        const organization = organizations[0]!
        const projects = await tx.project.findMany({ where: { organizationId: organization.id }, take: 2 })
        if (projects.length !== 1 || projects[0]!.name !== 'Private journey') throw new Error('Fixture project changed')
        const project = projects[0]!
        const teams = await tx.team.findMany({ where: { projectId: project.id }, take: 2 })
        if (teams.length !== 1 || teams[0]!.name !== 'Installed fixture owner') throw new Error('Fixture team changed')
        const team = teams[0]!
        const owners = await tx.organizationMember.findMany({ where: { organizationId: organization.id },
          include: { user: true }, take: 2 })
        const owner = owners[0]?.user
        if (owners.length !== 1 || owners[0]!.role !== 'owner' || !owner
          || owner.email !== `installed-${resumeId}@fixture.invalid`
          || await tx.productAccountLink.count({ where: { userId: owner.id } }) !== 0
          || await tx.teamMember.count({ where: { teamId: team.id, userId: owner.id, role: 'admin' } }) !== 1) {
          throw new Error('Fixture is not the original unbound local owner')
        }
        return { organization, project, team, owner }
      }
      if (organizations.length !== 0) throw new Error('Installed fixture database is not exclusive and empty')
      const organization = await tx.organization.create({ data: { name: `Installed ChatGPT ${fixtureId}` } })
      const project = await tx.project.create({ data: { organizationId: organization.id, name: 'Private journey' } })
      const team = await tx.team.create({ data: { projectId: project.id, name: 'Installed fixture owner' } })
      // This is an unbound local installation, not an SSO identity/profile mirror.
      const owner = await tx.user.create({ data: { email: `installed-${fixtureId}@fixture.invalid`,
        displayName: 'Installed fixture local owner' } })
      await tx.organizationMember.create({ data: { organizationId: organization.id, userId: owner.id, role: 'owner' } })
      await tx.teamMember.create({ data: { teamId: team.id, userId: owner.id, role: 'admin' } })
      await tx.scopedSetting.create({ data: { organizationId: organization.id, scope: 'organization',
        key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, value: true, updatedByUserId: owner.id } })
      return { organization, project, team, owner }
    }, { maxWait: 10_000, timeout: 30_000 })
    const { organization, project, team, owner } = scope
    // Use the normal installation's idempotent policy bootstrap. An empty
    // organization correctly denies manual invocation even for its owner.
    await prisma.$transaction(tx => seedDefaultPolicies(tx, organization.id, owner.id))
    const session = await context.buildSessionForUser({ userId: owner.id, organizationId: organization.id,
      projectId: project.id, teamId: team.id, providerId: 'local', providerType: 'local-bootstrap', roles: ['owner'] })
    const refresh = await issueRefreshToken(prisma, { userId: owner.id, organizationId: organization.id,
      sessionId: session.sessionId, providerId: 'local', providerType: 'local-bootstrap', ttlSeconds: 86400 })
    built = await buildApp({ serverContext: context })
    const running = built
    running.app.addHook('onError', async (_request, _reply, error) => {
      const code = z.string().regex(/^(?:[A-Z_]{1,80}|P[0-9]{4})$/u).safeParse(error.code)
      process.stdout.write(`CHATGPT_INSTALLED_FIXTURE ${JSON.stringify({ operation: 'server-error',
        errorName: error.name, ...(code.success ? { domainCode: code.data } : {}),
        stack: error.stack?.split('\n').filter(frame => frame.trim().startsWith('at ')).slice(0, 8),
      })}\n`)
    })
    const registeredThreads = new Set<string>()
    const register = running.realtimeHub.addSseConnection.bind(running.realtimeHub)
    running.realtimeHub.addSseConnection = async (...args: Parameters<typeof register>) => {
      const connection = await register(...args)
      if (args[0].kind === 'thread') registeredThreads.add(args[0].threadId)
      return connection
    }
    const { startWorker } = await import('@nessie/worker')
    const worker = await startWorker({ localInferenceFrames: running.localInferenceFrames })
    running.app.addHook('onClose', async () => { await worker.stop() })
    await running.app.listen({ host: '127.0.0.1', port: 5864 })
    const health = await originalFetch(`${INSTALLED_API_ORIGIN}/api/health`)
    if (!health.ok) throw new Error('Installed fixture API failed health verification')
    const ownerAccess = createInstalledOwnerAccess(running.app, session.token, refresh.rawToken)
    const ownerRequest = ownerAccess.request
    const ownerStream = async (threadId: string, signal: AbortSignal) => {
      const response = await originalFetch(`${INSTALLED_API_ORIGIN}/api/v1/messaging/threads/${threadId}/stream`,
        { headers: { authorization: `Bearer ${await ownerAccess.accessToken()}`, origin: INSTALLED_API_ORIGIN }, signal })
      if (!response.ok || !response.body) throw new Error('Owner SSE admission refused')
      await waitForInstalledFixture(async () => registeredThreads.has(threadId) ? true : null)
      return response.body
    }
    return { fixtureId, resumed: resumeId !== null, prisma, ownerRequest, ownerStream,
      publicScope: { apiOrigin: INSTALLED_API_ORIGIN, organizationId: organization.id, teamId: team.id,
        ownerUserId: owner.id },
      assertNoDeploymentCalls: () => { if (deploymentCalls !== 0) throw new Error('Deployment provider was reached') },
      deploymentCalls: () => deploymentCalls,
      wireCalls: () => Object.fromEntries(wireCalls),
      close,
    }
  } catch (error) {
    try { await close() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Installed fixture initialization and cleanup failed')
    }
    throw error
  }
}
export type InstalledChatgptServer = Awaited<ReturnType<typeof openInstalledChatgptServer>>

export const waitForInstalledFixture = async <T>(read: () => Promise<T | null>, timeoutMs = 60_000): Promise<T> => {
  const deadline = Date.now() + Math.min(timeoutMs, 120_000)
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== null) return value
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Installed fixture observation timed out')
}
