import assert from 'node:assert/strict'
import test from 'node:test'
import { vaultAuthorityFixture } from './secret-vault-authority-fixture.js'
import { prepareSecretVaultAuthority } from '../src/services/secret-vault-authority/context.js'
import { requireSessionSecretUse } from '../src/services/secret-session-use.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('session secret use requires the current pinned owner or explicit use grant in the selected team', async t => {
  const f = await vaultAuthorityFixture(t)
  const own = await f.secret('SESSION_OWN', 'personal', f.user.id, f.user.uoaSub)
  const other = await f.secret('SESSION_OTHER', 'personal', f.recipient.id, f.recipient.uoaSub)
  const sibling = await f.secret('SESSION_SIBLING', 'team', f.sibling.id)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  assert.equal((await requireSessionSecretUse(f.prisma, authority, own.id)).id, own.id)
  await assert.rejects(requireSessionSecretUse(f.prisma, authority, other.id))
  const grant = await f.prisma.secretGrant.create({ data: { secretId: other.id, principalType: 'user',
    principalId: f.user.id, principalUoaSubject: f.user.uoaSub,
    permissions: ['manage'], createdById: f.recipient.id } })
  await assert.rejects(requireSessionSecretUse(f.prisma, authority, other.id))
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { permissions: ['use'] } })
  assert.equal((await requireSessionSecretUse(f.prisma, authority, other.id)).id, other.id)
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { expiresAt: new Date(0) } })
  await assert.rejects(requireSessionSecretUse(f.prisma, authority, other.id))
  await f.prisma.secretGrant.create({ data: { secretId: sibling.id, principalType: 'user',
    principalId: f.user.id, principalUoaSubject: f.user.uoaSub, permissions: ['use'], createdById: f.recipient.id } })
  await assert.rejects(requireSessionSecretUse(f.prisma, authority, sibling.id))
  await f.prisma.secret.update({ where: { id: own.id }, data: { status: 'revoked' } })
  await assert.rejects(requireSessionSecretUse(f.prisma, authority, own.id))
})
