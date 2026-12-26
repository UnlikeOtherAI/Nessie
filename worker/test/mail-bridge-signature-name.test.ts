import assert from 'node:assert/strict'
import { test } from 'node:test'

import { serviceDepsFor } from '../src/run/pa-tools/mail-bridge-shared.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

test('a calendar reply an agent sends by email signs with the acting person\u2019s current name', async () => {
  const identity = { subject: 's1', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }
  const context = {
    actorContext: { tenant: { organizationId: 'o', teamId: 't' }, actor: { actorId: 'u1', actorType: 'user' },
      actionContext: { uoaIdentity: identity } },
    atRestEncryptionKeyRing: 'key',
    prisma: {},
    personDisplays: {
      invalidateOrganization: () => undefined,
      resolve: async () => [{ userId: 'u1', displayName: 'Ada Lovelace' }],
    },
  } as unknown as BuiltinToolRuntimeContext

  assert.equal(await serviceDepsFor(context).signaturePersonName('u1'), 'Ada Lovelace')
})
