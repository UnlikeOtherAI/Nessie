import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { requireMailMutationRequest } from '../src/routes/connected-mail-route-context.js'
import type { RouteDeps } from '../src/routes/types.js'

test('operator mutations accept configured organization/team hosts and reject foreign origins', async () => {
  const app = Fastify()
  const deps = { allowedCorsOrigins: new Set(['https://app.nessie.works']), config: { mode: 'hosted' },
    teamHostBaseDomain: 'nessie.works', parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      request.headers['content-type'] === 'application/json' } as RouteDeps
  app.post('/operator', (request, reply) => requireMailMutationRequest(request, reply, deps) ? { saved: true } : reply)
  try {
    for (const origin of ['https://app.nessie.works', 'https://kilomayo.nessie.works',
      'https://general.kilomayo.nessie.works']) {
      const response = await app.inject({ method: 'POST', url: '/operator', headers: { origin }, payload: { setup: true } })
      assert.equal(response.statusCode, 200, response.body)
    }
    for (const origin of ['https://nessie.works.attacker.test', 'https://attacker-nessie.works',
      'http://kilomayo.nessie.works', 'null', undefined]) {
      const response = await app.inject({ method: 'POST', url: '/operator',
        headers: origin ? { origin } : {}, payload: { setup: true } })
      assert.equal(response.statusCode, 403, response.body)
    }
  } finally { await app.close() }
})
