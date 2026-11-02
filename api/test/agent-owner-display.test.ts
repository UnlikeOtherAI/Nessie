import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AgentRecord } from '@nessie/schemas'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { RouteDeps } from '../src/routes/types.js'
import { hydrateAgentOwnerNames } from '../src/services/agent-owner-display.js'

const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
  tenant: { organizationId: randomUUID(), teamId: randomUUID() },
  actionContext: { requestId: 'original-reader', uoaIdentity: { subject: 'reader', organizationId: 'org',
    teamId: 'team', tokenVersion: 3, assuranceCredentialId: randomUUID() } } })

test('agent index displays current exact-team names and discards durable profile copies', async () => {
  const userId = randomUUID()
  let available = true
  const deps = { prisma: {}, personDisplays: { resolve: async (_db, input) => {
    assert.equal(input.organizationId, actor.tenant.organizationId)
    assert.equal(input.teamId, actor.tenant.teamId)
    assert.deepEqual(input.identity, actor.actionContext.uoaIdentity)
    assert.deepEqual(input.userIds, [userId])
    return available ? [{ userId, subject: 'owner', displayName: 'Current name', email: null,
      avatarUrl: null, lifecycle: 'ACTIVE', avatarAttachmentId: 'copied-avatar' }] : []
  } } } as Pick<RouteDeps, 'prisma' | 'personDisplays'>
  const rows = [{ owner: { userId, displayName: 'Stored canary', ownerState: 'unknown',
    avatarAttachmentId: 'stored-avatar' } }] as AgentRecord[]
  assert.deepEqual((await hydrateAgentOwnerNames(deps, actor, rows))[0]!.owner,
    { userId, ownerState: 'unknown', displayName: 'Current name' })
  available = false
  assert.deepEqual((await hydrateAgentOwnerNames(deps, actor, rows))[0]!.owner, { userId, ownerState: 'unknown' })
  deps.personDisplays.resolve = async () => { throw new Error('Directory unavailable') }
  await assert.rejects(hydrateAgentOwnerNames(deps, actor, rows), /Directory unavailable/)
})
