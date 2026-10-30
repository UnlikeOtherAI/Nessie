import assert from 'node:assert/strict'
import test from 'node:test'
import { issueSiteAgentSessionHandoff,
  readSiteAgentSessionHandoff } from '../src/services/site-agent-session-handoff.js'

const target = { installationId: '78000000-0000-4000-8000-000000000011', hostOrigin: 'https://site.example.test' }
const value = { ...target, subject: 'person', organizationId: 'org', teamId: 'team', code: 'a'.repeat(43),
  configUrl: 'https://api.nessie.test/api/auth/uoa/config?organizationId=org&theme=nessie' }
test('site handoffs are confidential, exact-scope, purpose-bound and expire after sixty seconds', () => {
  const token = issueSiteAgentSessionHandoff(value, 'secret', 1000)
  assert.ok(!token.includes(value.code))
  assert.ok(!token.includes(value.configUrl))
  assert.deepEqual(readSiteAgentSessionHandoff(token, target, 'secret', 1000), { ...value, expiresAt: 61000 })
  for (const changed of [{ ...target, hostOrigin: 'https://other.example.test' },
    { ...target, installationId: '78000000-0000-4000-8000-000000000012' }]) {
    assert.equal(readSiteAgentSessionHandoff(token, changed, 'secret', 1000), null)
  }
  assert.equal(readSiteAgentSessionHandoff(token, target, 'wrong', 1000), null)
  assert.equal(readSiteAgentSessionHandoff(token + 'x', target, 'secret', 1000), null)
  assert.equal(readSiteAgentSessionHandoff(token, target, 'secret', 61000), null)
})

for (const firstParty of [false, true]) test(
  `the ${firstParty ? 'Nessie tenant' : 'external'} exchange rejects forged targets before using the UOA grant`, async () => {
  const { default: Fastify } = await import('fastify')
  const { registerAuthDebugLoginRoutes } = await import('../src/routes/auth-debug-login.js')
  const app = Fastify()
  let consumed = false
  let calls = 0
  const exchangeTarget = { ...target, hostOrigin: firstParty ? 'https://team.nessie.test' : target.hostOrigin }
  const deps = {
    authSecret: 'secret', siteAgentFrameOrigin: 'https://app.nessie.test',
    siteAgentPilot: firstParty ? { installationId: 'registered', origin: 'https://app.nessie.test' } : null,
    teamHostBaseDomain: 'nessie.test',
    allowedCorsOrigins: new Set(['https://app.nessie.test']),
    config: { mode: 'local', api: { rateLimit: { loginIp: { max: 100, windowMs: 60000 } } } },
    rateLimiter: { guard: async () => ({ allowed: true }) },
    prisma: { siteAgentInstallation: { findFirst: async () => ({ id: 'registered',
      publicId: target.installationId, frontendOrigin: target.hostOrigin }) } },
  } as unknown as import('../src/routes/types.js').RouteDeps
  const upstream = {
    redeem: async (_code: string, configUrl?: string) => {
      assert.equal(configUrl, value.configUrl, 'The UOA grant must retain its original organisation-bound config')
      calls += 1
      if (consumed) throw new Error('spent')
      consumed = true
      return { identity: { externalSubject: 'another-person', team: { activeOrgId: 'org', activeTeamId: 'team' } } }
    },
  } as unknown as NonNullable<Parameters<typeof registerAuthDebugLoginRoutes>[3]>
  registerAuthDebugLoginRoutes(app, deps, async () => { throw new Error('No session may be issued') }, upstream)
  const sealed = issueSiteAgentSessionHandoff({ ...value, ...exchangeTarget }, 'secret')
  const redeem = (siteAgent: typeof target, origin = 'https://app.nessie.test') => app.inject({
    method: 'POST', url: '/api/auth/debug-login/redeem', headers: { origin }, payload: { token: sealed, siteAgent },
  })
  try {
    assert.equal((await redeem({ ...exchangeTarget, hostOrigin: 'https://forged.test' })).statusCode, 403)
    assert.equal((await redeem(exchangeTarget, exchangeTarget.hostOrigin)).statusCode, 403)
    assert.equal(calls, 0)
    assert.equal((await redeem(exchangeTarget)).statusCode, 403, 'The exchanged human must match the sealed subject')
    assert.equal((await redeem(exchangeTarget)).statusCode, 401, 'UOA refuses reuse even while the envelope is unexpired')
    assert.equal(calls, 2)
  } finally { await app.close() }
})
