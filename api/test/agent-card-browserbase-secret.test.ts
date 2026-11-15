import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentCardSpec } from '@nessie/schemas'
import { AgentCardSecretPlacementError, resolveAgentCardSecretPlacements } from '../src/services/agent-card-secret-placement.js'

for (const scope of ['user', 'team', 'organization'] as const) {
  for (const isOrganizationAdmin of [false, true]) {
    test(`legacy ${scope} key cards are refused for ${isOrganizationAdmin ? 'administrators' : 'members'}`, async () => {
      let probes = 0, writes = 0
      const spec: AgentCardSpec = { schemaVersion: 1, title: 'Connect Browserbase',
        actions: [{ key: 'connect', label: 'Connect', style: 'primary', submits: true }],
        blocks: [{ type: 'secret', key: 'browserbase_api_key', label: 'API key',
          destination: { kind: 'browserbase_connection', scope } }],
      }
      await assert.rejects(resolveAgentCardSecretPlacements({} as never, {
        browserCloud: { clientFactory: () => { probes++; throw new Error('Provider must not be called') },
          storeSecret: async () => { writes++; return 'secret_browserbase_forbidden' } },
        isOrganizationAdmin, organizationId: '11111111-1111-4111-8111-111111111111',
        teamId: '33333333-3333-4333-8333-333333333333', userId: '22222222-2222-4222-8222-222222222222',
        spec, secrets: { browserbase_api_key: 'synthetic_key_must_not_escape' },
      }), (error: unknown) => error instanceof AgentCardSecretPlacementError
        && error.code === 'CARD_SECRET_REFUSED' && !error.message.includes('synthetic_key'))
      assert.equal(probes, 0); assert.equal(writes, 0)
    })
  }
}
