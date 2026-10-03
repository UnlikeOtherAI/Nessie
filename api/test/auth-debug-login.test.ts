import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerAuthDebugLoginRoutes } from '../src/routes/auth-debug-login.js'
import type { RouteDeps } from '../src/routes/types.js'

const token = 'debug_abcdefghijklmnopqrstuvwxyz0123456789'
const config = { mode: 'local', api: { rateLimit: { loginIp: { max: 100, windowMs: 60_000 } } } }
const rateLimiter = { guard: async () => ({ allowed: true }) }
const build = () => {
  const app = Fastify()
  let redeemCalls = 0
  const deps = {
    config, rateLimiter, allowedCorsOrigins: ['https://app.nessie.test'], teamHostBaseDomain: null,
    authenticateRequest: async () => ({ claims: { providerType: 'local', sub: 'human' } }),
    prisma: { refreshToken: { findUnique: async () => null } },
  } as unknown as RouteDeps
  registerAuthDebugLoginRoutes(app, deps, async () => { throw new Error('must not issue cookie') }, {
    issue: async () => { throw new Error('must not issue code') },
    redeem: async () => { redeemCalls += 1; throw new Error('consumed or expired') },
  })
  return { app, calls: () => redeemCalls }
}
test('foreign origin cannot redeem and no-store is set for accepted requests', async () => {
  const { app, calls } = build()
  try {
    const denied = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      headers: { origin: 'https://foreign.test' }, payload: { token } })
    assert.equal(denied.statusCode, 403)
    assert.equal(calls(), 0)
    const expired = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem', payload: { token } })
    assert.equal(expired.statusCode, 401)
    assert.equal(expired.headers['cache-control'], 'no-store')
    assert.equal(calls(), 1)
    assert.equal(expired.headers['set-cookie'], undefined)
  } finally { await app.close() }
})
test('refuses legacy dumps and local/machine issuance before upstream', async () => {
  const { app, calls } = build()
  try {
    const legacy = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      payload: { tokens: { accessToken: token } } })
    assert.equal(legacy.statusCode, 400)
    assert.equal(calls(), 0)
    const local = await app.inject({ method: 'POST', url: '/api/auth/debug-login/issue', payload: {} })
    assert.equal(local.statusCode, 403)
    assert.equal(local.headers['set-cookie'], undefined)
  } finally { await app.close() }
})
