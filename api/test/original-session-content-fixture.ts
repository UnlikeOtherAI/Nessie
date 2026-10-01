import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import { withoutTeamAuthority, withTeamAuthority } from '@nessie/runtime'

import { createConfidentialUoaIssuerFixture } from './uoa-confidential-issuer-fixture.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'

const requireProtectedContentFixture = (): void => {
  const roles = [['DATABASE_URL', 'runtime'], ['AUTH_CONTROL_DATABASE_URL', 'auth'],
    ['POLICY_CONTROL_DATABASE_URL', 'policy'], ['DISPATCH_CONTROL_DATABASE_URL', 'dispatch'],
    ['DESCRIPTOR_CONTROL_DATABASE_URL', 'descriptor']] as const
  try {
    const runtime = new URL(process.env.DATABASE_URL!)
    const prefix = process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX
    if (!/^\/nessie_team_isolation_db_[a-z0-9_]+$/.test(runtime.pathname)
      || !prefix || !/^[a-z][a-z0-9_]{4,45}$/.test(prefix)) throw new Error()
    for (const [name, suffix] of roles) {
      const url = new URL(process.env[name]!)
      if (url.hostname !== runtime.hostname || url.port !== runtime.port || url.pathname !== runtime.pathname
        || url.username !== `${prefix}_${suffix}` || !url.password) throw new Error()
    }
    for (const name of ['NESSIE_SCOPE_AUDIENCE', 'NESSIE_SCOPE_SIGNING_KEY_ID', 'NESSIE_SCOPE_SIGNING_KEY_FILE']) {
      if (!process.env[name]) throw new Error()
    }
  } catch { throw new Error('An exclusively owned protected content fixture with all five roles is required.') }
}

/** The fixture parent performs a real confidential exchange; serving clients keep its original SID. */
export const createOriginalContentSessionFixture = async (options: {
  authBaseUrl?: string; authSecret?: string; encryption?: { activeVersion: string; keys: Record<string, string> }
} = {}) => {
  requireProtectedContentFixture()
  const f = await createConfidentialUoaIssuerFixture({ ...options, authBaseUrl: options.authBaseUrl ?? 'https://example.com' })
  const originalFetch = globalThis.fetch
  const providerOrigin = new URL(f.settings.authBaseUrl).origin
  // Only the controlled issuer is simulated. AUTH, content and DISPATCH use their genuine native roles.
  globalThis.fetch = async (request, init) => {
    const url = new URL(request instanceof Request ? request.url : String(request))
    if (url.origin !== providerOrigin) return originalFetch(request, init)
    return f.deps.fetchImpl(url.toString(), init)
  }
  try {
    f.state.role = 'owner'
    const sessions = new WeakSet<object>()
    const login: typeof f.login = async (...args) => {
      const issued = await f.login(...args)
      sessions.add(issued)
      return issued
    }
    const session = await login(f.teams[0]!)
    assert.equal(f.bootstrapErrors.length, 0, 'Original session product bootstrap must finish.')
    const admit = createSessionTeamAdmission(f.authSecret, f.deps)
    const runSession = <T>(issued: typeof session, body: () => Promise<T>): Promise<T> => {
      if (!sessions.has(issued)) throw new Error('The original session issued by this fixture is required.')
      return withoutTeamAuthority(async () =>
        withTeamAuthority((await admit(issued.token)).authority, async () => await body()))
    }
    const run = <T>(body: () => Promise<T>): Promise<T> => runSession(session, body)
    const close = async () => {
      globalThis.fetch = originalFetch
      await f.close()
    }
    return { ...f, login, session, run, runSession, close }
  } catch (error) {
    globalThis.fetch = originalFetch
    await f.close().catch(() => undefined)
    throw error
  }
}

type OriginalSessionRunner = <T>(body: () => Promise<T>) => Promise<T>

/** Assertion/setup access is pinned to one genuine fixture session, never inferred from query selectors. */
export const bindHarnessPrismaToSession = (prisma: PrismaClient, run: OriginalSessionRunner): PrismaClient =>
  new Proxy(prisma, {
    get: (target, property) => {
      if (property === '$transaction') return (callback: unknown, options?: unknown) => {
        if (typeof callback !== 'function') throw new Error('Harness content transactions require a callback.')
        return run(async () => Reflect.apply(target.$transaction, target, [callback, options]))
      }
      if (property === '$connect' || property === '$disconnect') return Reflect.get(target, property).bind(target)
      if (typeof property !== 'string' || property.startsWith('_') || property === '$extends') {
        throw new Error('The harness cannot expose a private serving client.')
      }
      const value: unknown = Reflect.get(target, property)
      if (typeof value === 'function') return (...args: unknown[]) => run(async () =>
        await Reflect.apply(value, target, args))
      if (!value || typeof value !== 'object') throw new Error('Unknown harness database operation.')
      return new Proxy(value, {
        get: (delegate, method) => (...args: unknown[]) => run(async () => {
          const operation: unknown = Reflect.get(delegate, method)
          if (typeof operation !== 'function') throw new Error('Unknown harness database operation.')
          return await Reflect.apply(operation, delegate, args)
        }),
      })
    },
  })

export const bindHarnessPoolToSession = (pool: Pool, run: OriginalSessionRunner): Pool => new Proxy(pool, {
  get: (target, property) => {
    if (property === 'query') return (...args: unknown[]) => run(async () =>
      await Reflect.apply(target.query, target, args))
    if (property === 'connect') throw new Error('Harness assertion SQL cannot retain a raw connection.')
    const value: unknown = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  },
})
