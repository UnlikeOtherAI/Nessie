import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { createWorkerPersonReader } from '../src/run/person-displays.js'
import { HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import { RunAuthorityUnavailableError } from '../src/run/run-live-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const actor = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'original-person-read',
    uoaIdentity: { subject: 'original', organizationId: 'org', teamId: 'team', tokenVersion: 0,
      assuranceCredentialId: id } } })
const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
  user: { findMany: async () => { throw new Error('must not read copied profiles') } },
} as unknown as PrismaClient
const scope = () => ({ actorContext: actor(), organizationId: id, teamId: id })

test('worker person names use only the injected original selected-team reader', async () => {
  let calls = 0
  const displays: LivePersonDisplayResolver = { invalidateOrganization: () => {}, resolve: async (db, input) => {
    calls += 1
    assert.equal(db, prisma)
    assert.deepEqual(input, { organizationId: id, teamId: id, userIds: [id],
      identity: actor().actionContext.uoaIdentity })
    return [{ userId: id, subject: 'original', displayName: calls === 1 ? 'Current name' : null,
      email: null, avatarUrl: null, lifecycle: 'ACTIVE' }]
  } }
  const read = createWorkerPersonReader(prisma, scope(), displays)
  assert.equal((await read([id, id])).get(id), 'Current name')
  assert.equal((await read([id])).get(id), null)
})

test('missing and unavailable directory dependencies never reveal a copied name', async () => {
  await assert.rejects(createWorkerPersonReader(prisma, scope())([id]), RunAuthorityUnavailableError)
  const displays: LivePersonDisplayResolver = { invalidateOrganization: () => {},
    resolve: async () => { throw new Error('upstream unavailable') } }
  await assert.rejects(createWorkerPersonReader(prisma, scope(), displays)([id]), RunAuthorityUnavailableError)
  await assert.rejects(createWorkerPersonReader(prisma,
    { ...scope(), teamId: 'another-team' }, displays)([id]), HumanAuthorityDeferredError)
})

test('a machine purpose does not acquire directory access as a person', async () => {
  const machine = actor()
  machine.actor = { actorType: 'agent', actorId: id }
  delete machine.actionContext.uoaIdentity
  const displays: LivePersonDisplayResolver = { invalidateOrganization: () => {},
    resolve: async () => { throw new Error('machine has no person credentials') } }
  const read = createWorkerPersonReader(prisma, { ...scope(), actorContext: machine }, displays)
  assert.equal((await read([id])).get(id), null)
})
