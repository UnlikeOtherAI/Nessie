import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { createTeamSessionAdmitter, withTeamAuthority, type TeamAuthorityRecord } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { resolveExecutorHumanAccess } from '../src/executor-access.js'
import { executorSharingVisibility, resolveExecutorSharedAccess } from '../src/executor-shared-access.js'
import { getExecutorSharing } from '../src/executor-sharing.js'

const original = (): TeamAuthorityRecord => ({
  organizationId: randomUUID(), teamId: randomUUID(), principalKind: 'user', principalId: randomUUID(),
  subjectVersion: '0', authorityKind: 'human_session', authorityRef: randomUUID(), authorityFence: '0',
  evidenceDigest: 'a'.repeat(64), externalOrganizationId: null, externalTeamId: null, uoaSubject: null,
  uoaTokenVersion: null, localOrganizationRole: 'owner', localTeamRole: 'member', sourceMode: 'interactive',
  expiresAt: Date.now() + 30_000,
})
const admission = (row: TeamAuthorityRecord) => createTeamSessionAdmitter({
  uoaConfigured: false, resolveAuthority: async () => row,
}).authorize('verified original local issuer')

test('organization owner cannot use a sibling team selector, before any ACL or database lookup', async () => {
  const row = original()
  let reads = 0
  const client = new Proxy({}, { get: () => { reads += 1; throw new Error('No sibling lookup may occur.') } }) as PrismaClient
  const actor = { tenant: { organizationId: row.organizationId }, actor: {
    actorId: row.principalId, actorType: 'user',
  } } as AuthorizedActionContext
  await withTeamAuthority(await admission(row), async () => {
    await assert.rejects(getExecutorSharing(client, actor, randomUUID(), randomUUID()),
      { code: 'SCOPE_ENTITLEMENT_DENIED' })
    assert.equal(reads, 0)
  })
})

test('executor ACL resolution cannot borrow another human or organization authority', async () => {
  const row = original()
  let reads = 0
  const client = new Proxy({}, { get: () => { reads += 1; throw new Error('No identity borrowing is allowed.') } }) as PrismaClient
  const executor = { id: randomUUID(), projectId: null, scopeKind: 'organization' as const }
  await withTeamAuthority(await admission(row), async () => {
    const denied = { organizationRole: null, privateAssignment: 'none', projectRole: null }
    assert.deepEqual(await resolveExecutorHumanAccess(client, row.organizationId, randomUUID(), executor), denied)
    assert.deepEqual(await resolveExecutorHumanAccess(client, randomUUID(), row.principalId, executor), denied)
    assert.deepEqual(await resolveExecutorSharedAccess(client, executor.id, randomUUID()), { use: false, admin: false })
    assert.equal(reads, 0)
  })
})

test('current-team executor grants use admitted live roles without local SSO membership delegates', async () => {
  const row = original()
  let identityReads = 0
  const client = {
    organizationMember: { findUnique: () => { identityReads += 1; throw new Error('Retired identity mirror.') } },
    teamMember: { findFirst: () => { identityReads += 1; throw new Error('Retired identity mirror.') } },
    executorTeamAccess: { findFirst: async () => null },
    executorPrivateAssignment: { findFirst: async () => ({ role: 'admin' }) },
  } as unknown as PrismaClient
  await withTeamAuthority(await admission(row), async () => {
    assert.deepEqual(await resolveExecutorHumanAccess(client, row.organizationId, row.principalId,
      { id: randomUUID(), projectId: null, scopeKind: 'private' }),
    { organizationRole: 'owner', privateAssignment: 'admin', projectRole: null })
    assert.equal(identityReads, 0)
    const filter = executorSharingVisibility(row.principalId)
    assert.equal(filter.organizationId, row.organizationId)
    assert.equal(filter.teamId, row.teamId)
    assert.equal(JSON.stringify(filter).includes('members'), true, 'project ACLs remain normal team-scoped content')
    assert.equal(JSON.stringify(filter).includes('teamMember'), false)
    assert.deepEqual(executorSharingVisibility(randomUUID()), { id: { in: [] } })
  })
})
