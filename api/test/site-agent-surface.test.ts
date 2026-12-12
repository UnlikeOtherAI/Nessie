import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { resolveSiteAgentHostOrigin, siteAgentSurface } from '../src/services/site-agent-surface.js'
import { registerSiteAgentEmbedRoutes } from '../src/routes/site-agent-embed.js'

const installation = { id: '78000000-0000-4000-8000-000000000010',
  publicId: '78000000-0000-4000-8000-000000000011', frontendOrigin: 'https://app.nessie.test' }
const policy = { config: { mode: 'hosted' as const },
  siteAgentPilot: { installationId: installation.id, origin: 'https://nessie.test' },
  siteAgentFrameOrigin: 'https://nessie.test', teamHostBaseDomain: 'nessie.test' }

test('the selected helper follows deployment addresses without rewriting its registration', () => {
  for (const origin of ['https://nessie.test', 'https://acme.nessie.test', 'https://design.acme.nessie.test']) {
    const surface = siteAgentSurface(policy, installation, origin)
    assert.equal(surface?.config.hostOrigin, origin)
    assert.equal(surface?.config.frameOrigin, policy.siteAgentFrameOrigin)
    assert.equal(surface?.firstParty, true)
    assert.equal(surface?.pilot.origin, installation.frontendOrigin)
  }
  assert.equal(resolveSiteAgentHostOrigin(policy, installation), policy.siteAgentPilot.origin)
  for (const origin of ['https://evil-nessie.test', 'https://acme.nessie.test.evil.test',
    'https://a.b.c.nessie.test', 'https://acme.nessie.test:444', 'http://acme.nessie.test',
    'https://user@acme.nessie.test', 'https://acme.nessie.test/path', 'https://acme.nessie.test/', 'null']) {
    assert.equal(resolveSiteAgentHostOrigin(policy, installation, origin), null, origin)
  }
})

test('other installations stay bound to their exact stored origin', () => {
  const external = { ...installation, id: 'external', frontendOrigin: 'https://shop.example.test' }
  assert.equal(resolveSiteAgentHostOrigin(policy, external), external.frontendOrigin)
  for (const origin of ['https://nessie.test', 'https://acme.nessie.test', 'https://other.example.test']) {
    assert.equal(resolveSiteAgentHostOrigin(policy, external, origin), null)
  }
  assert.equal(siteAgentSurface(policy, external)?.firstParty, false)
  assert.equal(resolveSiteAgentHostOrigin({ ...policy, siteAgentPilot: null }, installation, 'https://nessie.test'), null)
  assert.equal(resolveSiteAgentHostOrigin({ ...policy, teamHostBaseDomain: undefined }, installation,
    'https://acme.nessie.test'), null)
})

test('bootstrap and frame policy agree on the exact admitted parent, and reject arbitrary parents', async () => {
  const app = Fastify()
  let deleted = false
  const deps = { ...policy, prisma: { siteAgentInstallation: { findFirst: async ({ where }: {
    where: { publicId: string; deletedAt: null; state: string; agent: { deletedAt: null } }
  }) => {
    assert.equal(where.deletedAt, null)
    assert.equal(where.state, 'draft')
    assert.equal(where.agent.deletedAt, null)
    return !deleted && where.publicId === installation.publicId ? installation : null
  } } } } as unknown as Parameters<typeof registerSiteAgentEmbedRoutes>[1]
  registerSiteAgentEmbedRoutes(app, deps)
  try {
    for (const origin of ['https://nessie.test', 'https://acme.nessie.test', 'https://evil.test']) {
      const query = `?origin=${encodeURIComponent(origin)}`
      const bootstrap = await app.inject({ method: 'GET',
        url: `/api/site-agent/installations/${installation.publicId}/bootstrap${query}`, headers: { origin } })
      const frame = await app.inject({ method: 'GET', url: `/api/site-agent/frame-policy/${installation.publicId}${query}` })
      if (origin === 'https://evil.test') {
        assert.equal(bootstrap.statusCode, 403)
        assert.equal(frame.statusCode, 403)
        assert.equal(frame.headers['x-nessie-frame-ancestor'], undefined)
      } else {
        assert.equal(bootstrap.statusCode, 200, bootstrap.body)
        assert.equal(bootstrap.json().data.hostOrigin, origin)
        assert.equal(bootstrap.headers['access-control-allow-origin'], origin)
        assert.equal(frame.statusCode, 204)
        assert.equal(frame.headers['x-nessie-frame-ancestor'], origin)
      }
    }
    deleted = true
    assert.equal((await app.inject({ method: 'GET',
      url: `/api/site-agent/frame-policy/${installation.publicId}?origin=https%3A%2F%2Facme.nessie.test`,
    })).statusCode, 404)
  } finally { await app.close() }
})
