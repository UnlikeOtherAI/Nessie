import assert from 'node:assert/strict'
import test from 'node:test'

import { ExecutorPairingClaimSchema } from '../executor-pairing-code.js'

test('a machine pairing claim preserves unavailable live UOA names as null', () => {
  const claim = ExecutorPairingClaimSchema.parse({
    claimDigest: `sha256:${'a'.repeat(64)}`,
    executorId: '00000000-0000-4000-8000-000000000001',
    machineName: 'Build machine',
    organization: { id: 'organization-1', name: null },
    scope: { kind: 'organization', organizationId: 'organization-1' },
    team: { id: 'team-1', name: null },
  })

  assert.equal(claim.organization.name, null)
  assert.equal(claim.team?.name, null)
})
