import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  admitSecretCreation, canManageSecret, canManageSecretScope, findLockAboveScope,
  lockSecretCreation, secretsVisibleToActor,
} from '../src/services/secret-vault-write.js'
import { prepareSecretVaultAuthority, readSecretVaultAuthority,
  SecretVaultAuthorityError } from '../src/services/secret-vault-authority/context.js'
import { prepareSecretGrantTarget, consumeSecretGrantTarget } from '../src/services/secret-vault-authority/grant-target.js'
import { vaultAuthorityFixture, loggedVaultPrisma } from './secret-vault-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('current UOA team admits an absent local member; selected team and product projects bound metadata', async t => {
  const f = await vaultAuthorityFixture(t)
  await f.prisma.projectMember.create({ data: { projectId: f.secondProject.id, userId: f.user.id } })
  const org = await f.secret('ORG', 'organization', f.organization.id)
  const team = await f.secret('TEAM', 'team', f.team.id)
  const product = await f.secret('PRODUCT', 'project', f.secondProject.id)
  await f.secret('PRIVATE_PROJECT', 'project', f.project.id)
  await f.secret('OTHER_TEAM', 'team', f.sibling.id)
  await f.secret('OTHER_PROJECT', 'project', f.siblingAnchor.id)
  const own = await f.secret('OWN', 'personal', f.user.id, f.user.uoaSub)
  await f.secret('PRIVATE_PERSON', 'personal', f.recipient.id, f.recipient.uoaSub)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), { rosterDeps: f.transport })
  assert.deepEqual(new Set((await secretsVisibleToActor({ authority, prisma: f.prisma })).map(row => row.id)),
    new Set([org.id, team.id, product.id, own.id]), 'ambient anchor project cannot hide an entitled second project')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.deepEqual(await f.prisma.user.findUnique({ where: { id: f.user.id },
    select: { email: true, displayName: true, avatarUrl: true } }), { email: null, displayName: null, avatarUrl: null })
})

dbTest('owner/admin shared-scope parity never exposes a personal owner or a sibling team', async t => {
  const f = await vaultAuthorityFixture(t)
  const personal = await f.secret('PRIVATE', 'personal', f.recipient.id, f.recipient.uoaSub)
  const shared = await f.secret('SHARED', 'team', f.team.id)
  const organization = await f.secret('ORGANIZATION', 'organization', f.organization.id)
  const project = await f.secret('PROJECT', 'project', f.secondProject.id)
  const foreign = await f.secret('FOREIGN', 'team', f.sibling.id)
  for (const role of ['owner', 'admin', 'member']) {
    f.state.role = role
    const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
      fresh: true, rosterDeps: f.transport,
    })
    const input = { authority, prisma: f.prisma }
    for (const permission of ['manage', 'delegate'] as const) {
      for (const secret of [shared, organization, project]) {
        assert.equal(await canManageSecret({ ...input, secret, permission }), role !== 'member')
      }
      assert.equal(await canManageSecret({ ...input, secret: personal, permission }), false)
      assert.equal(await canManageSecret({ ...input, secret: foreign, permission }), false)
    }
    const visible = await secretsVisibleToActor(input)
    assert.equal(visible.some(row => row.id === personal.id || row.id === foreign.id), false)
  }
})

dbTest('bound reads and target admission never consult local membership or write identity mirrors', async t => {
  const f = await vaultAuthorityFixture(t)
  await f.drainQueries()
  const queryStart = f.queries.length
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  await secretsVisibleToActor({ authority, prisma: f.prisma })
  const target = await prepareSecretGrantTarget({ authority, prisma: f.prisma, rosterDeps: f.transport,
    principalType: 'user', principalId: f.recipient.id })
  assert.ok(target)
  const before = f.requests.length
  assert.ok(await f.prisma.$transaction(tx => consumeSecretGrantTarget(tx, authority, target)))
  assert.equal(f.requests.length, before, 'under-lock consumption performs no provider HTTP')
  await f.drainQueries()
  const sql = f.queries.slice(queryStart).join('\n')
  assert.match(sql, /SELECT.*FROM "public"\."users"/)
  assert.doesNotMatch(sql, /(?:FROM|INTO|UPDATE) "public"\."(?:organization_members|team_members)"/)
  assert.doesNotMatch(sql, /(?:INSERT INTO|UPDATE|DELETE FROM) "public"\."users"/)
  assert.equal(await f.prisma.user.count({ where: { id: { in: [f.user.id, f.recipient.id, f.stranger.id] } } }), 3)
})

dbTest('grant consumption holds the validated target anchor until its metadata transaction finishes', async t => {
  const f = await vaultAuthorityFixture(t)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  const target = await prepareSecretGrantTarget({ authority, prisma: f.prisma, rosterDeps: f.transport,
    principalType: 'user', principalId: f.recipient.id })
  assert.ok(target)
  await f.prisma.$transaction(async tx => {
    assert.ok(await consumeSecretGrantTarget(tx, authority, target))
    await assert.rejects(f.prisma.$transaction(async competing => {
      await competing.$executeRawUnsafe("SET LOCAL lock_timeout = '150ms'")
      await competing.user.update({ where: { id: f.recipient.id }, data: { uoaSub: randomUUID() } })
    }), /lock timeout/)
  })
  assert.equal((await f.prisma.user.findUniqueOrThrow({ where: { id: f.recipient.id } })).uoaSub, f.recipient.uoaSub)
})

dbTest('secret-name admission locks use a driver-safe result and retain transaction serialization', async t => {
  const f = await vaultAuthorityFixture(t)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), { rosterDeps: f.transport })
  const key = `nessie:secret-name:${f.organization.id}:SERIALIZED`
  await f.prisma.$transaction(async tx => {
    await lockSecretCreation(tx, authority, 'SERIALIZED')
    const rows = await f.prisma.$queryRaw<Array<{ acquired: boolean }>>(Prisma.sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS acquired
    `)
    assert.equal(rows[0]?.acquired, false, 'the original organization/name key is held by another connection')
    await assert.rejects(f.prisma.$transaction(async competing => {
      await competing.$executeRawUnsafe("SET LOCAL lock_timeout = '150ms'")
      await lockSecretCreation(competing, authority, 'SERIALIZED')
    }), /lock timeout/u)
    await f.prisma.$transaction(other => lockSecretCreation(other, authority, 'INDEPENDENT'))
  })
  await f.prisma.$transaction(tx => lockSecretCreation(tx, authority, 'SERIALIZED'))
  await assert.rejects(f.prisma.$transaction(async tx => {
    await lockSecretCreation(tx, authority, 'SERIALIZED')
    throw new Error('SYNTHETIC_LOCK_ROLLBACK')
  }), /SYNTHETIC_LOCK_ROLLBACK/u)
  await f.prisma.$transaction(tx => lockSecretCreation(tx, authority, 'SERIALIZED'))
})

dbTest('a product grant cannot mint team admission or broaden a shared permission', async t => {
  const f = await vaultAuthorityFixture(t)
  const shared = await f.secret('SHARED_GRANT', 'organization', f.organization.id)
  const grant = await f.prisma.secretGrant.create({ data: { secretId: shared.id, principalType: 'user',
    principalId: f.user.id, principalUoaSubject: f.user.uoaSub, permissions: ['delegate'], createdById: f.recipient.id } })
  const actor = await f.actor()
  const authority = await prepareSecretVaultAuthority(f.prisma, actor, { rosterDeps: f.transport })
  const input = { authority, prisma: f.prisma, secret: shared }
  assert.equal(await canManageSecret({ ...input, permission: 'delegate' }), true)
  assert.equal(await canManageSecret({ ...input, permission: 'manage' }), false)
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { expiresAt: new Date(Date.now() - 1_000) } })
  assert.equal(await canManageSecret({ ...input, permission: 'delegate' }), false)
  f.state.active = false
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, actor, {
    fresh: true, rosterDeps: f.transport,
  }), SecretVaultAuthorityError)
})

dbTest('personal management needs its pinned owner or the exact live, unexpired product permission', async t => {
  const f = await vaultAuthorityFixture(t)
  const personal = await f.secret('PRIVATE', 'personal', f.recipient.id, f.recipient.uoaSub)
  const own = await f.secret('OWN', 'personal', f.user.id, f.user.uoaSub)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), { rosterDeps: f.transport })
  const input = { authority, prisma: f.prisma, permission: 'manage' as const }
  assert.equal(await canManageSecret({ ...input, secret: own }), true)
  const grant = await f.prisma.secretGrant.create({ data: { secretId: personal.id, principalType: 'user',
    principalId: f.user.id, principalUoaSubject: f.user.uoaSub, permissions: ['use', 'reveal'], createdById: f.recipient.id } })
  assert.equal(await canManageSecret({ ...input, secret: personal }), false)
  assert.equal((await secretsVisibleToActor(input)).some(row => row.id === personal.id), false)
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { permissions: ['delegate'] } })
  assert.equal(await canManageSecret({ ...input, secret: personal, permission: 'delegate' }), true)
  assert.equal(await canManageSecret({ ...input, secret: personal }), false)
  assert.equal((await secretsVisibleToActor(input)).some(row => row.id === personal.id), true)
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: {
    permissions: ['manage'], expiresAt: new Date(Date.now() - 1_000),
  } })
  assert.equal(await canManageSecret({ ...input, secret: personal }), false)
})

dbTest('unresolved, aliased and changed historical identity references cannot revive a grant', async t => {
  const f = await vaultAuthorityFixture(t)
  const legacy = await f.secret('UNRESOLVED_OWNER', 'personal', f.user.id)
  const other = await f.secret('OTHER_OWNER', 'personal', f.recipient.id, f.recipient.uoaSub)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), { rosterDeps: f.transport })
  const input = { authority, prisma: f.prisma, permission: 'manage' as const }
  assert.equal(await canManageSecret({ ...input, secret: legacy }), false)
  const grant = await f.prisma.secretGrant.create({ data: { secretId: other.id, principalType: 'user',
    principalId: f.user.id, permissions: ['manage'], createdById: f.recipient.id } })
  assert.equal(await canManageSecret({ ...input, secret: other }), false, 'NULL subject is not an alias for the current human')
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { principalUoaSubject: f.user.uoaSub } })
  assert.equal(await canManageSecret({ ...input, secret: other }), true)
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: { principalId: randomUUID() } })
  assert.equal(await canManageSecret({ ...input, secret: other }), false, 'a subject match never unions historical UUID grants')
  await f.prisma.secretGrant.update({ where: { id: grant.id }, data: {
    principalId: f.user.id, principalUoaSubject: 'different-stable-subject',
  } })
  assert.equal(await canManageSecret({ ...input, secret: other }), false)
  await f.prisma.user.update({ where: { id: f.user.id }, data: { uoaSub: randomUUID() } })
  await assert.rejects(readSecretVaultAuthority(f.prisma, authority), SecretVaultAuthorityError)
})

dbTest('scope admission and lock ancestry stay inside the selected team, independent of ambient project', async t => {
  const f = await vaultAuthorityFixture(t)
  f.state.role = 'admin'
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  const input = { authority, prisma: f.prisma }
  assert.equal((await canManageSecretScope({ ...input, scopeType: 'team', scopeId: f.team.id })).allowed, true)
  assert.equal((await canManageSecretScope({ ...input, scopeType: 'team', scopeId: f.sibling.id })).allowed, false)
  assert.equal((await canManageSecretScope({ ...input, scopeType: 'project', scopeId: f.secondProject.id })).allowed, true)
  assert.equal((await canManageSecretScope({ ...input, scopeType: 'project', scopeId: f.siblingAnchor.id })).allowed, false)
  assert.equal((await canManageSecretScope({ ...input, scopeType: 'personal', scopeId: f.recipient.id })).allowed, false)
  await f.secret('SIBLING_LOCK', 'team', f.sibling.id, null, true)
  assert.equal(await findLockAboveScope({ ...input, name: 'SIBLING_LOCK', scopeType: 'personal', scopeId: f.user.id }), null)
  const organizationLock = await f.secret('CASCADE', 'organization', f.organization.id, null, true)
  await f.secret('CASCADE', 'team', f.team.id, null, true)
  await assert.rejects(admitSecretCreation({ ...input, name: 'CASCADE', scopeType: 'personal' }),
    (error: unknown) => (error as { code: string }).code === 'SECRET_LOCKED_ABOVE')
  assert.equal((await findLockAboveScope({ ...input, name: 'CASCADE', scopeType: 'project',
    scopeId: f.secondProject.id }))?.reference, organizationLock.reference)
  const projectLock = await f.secret('PRODUCT_LOCK', 'project', f.secondProject.id, null, true)
  assert.equal((await findLockAboveScope({ ...input, name: 'PRODUCT_LOCK', scopeType: 'personal',
    scopeId: f.user.id }))?.reference, projectLock.reference)
  assert.equal(await findLockAboveScope({ ...input, name: 'PRODUCT_LOCK', scopeType: 'project',
    scopeId: f.project.id }), null)
})

dbTest('local mirrors cannot override UOA revocation, outage, stale assurance or source mismatch', async t => {
  const f = await vaultAuthorityFixture(t)
  await f.prisma.organizationMember.create({ data: { organizationId: f.organization.id, userId: f.user.id, role: 'owner' } })
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id } })
  const actor = await f.actor()
  const authority = await prepareSecretVaultAuthority(f.prisma, actor, { rosterDeps: f.transport })
  f.state.active = false
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, actor, {
    fresh: true, rosterDeps: f.transport,
  }), SecretVaultAuthorityError)
  f.state.active = true
  f.state.offline = true
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, actor, { fresh: true, rosterDeps: f.transport }),
    (error: unknown) => (error as { status: number }).status === 503)
  f.state.offline = false
  f.state.stale = true
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, actor, {
    fresh: true, rosterDeps: f.transport,
  }), SecretVaultAuthorityError)
  f.state.stale = false
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  await assert.rejects(readSecretVaultAuthority(f.prisma, authority), SecretVaultAuthorityError)
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, {
    ...actor, tenant: { ...actor.tenant, teamId: f.sibling.id },
  },
    { rosterDeps: f.transport }), SecretVaultAuthorityError)
  await assert.rejects(prepareSecretVaultAuthority(f.prisma, JSON.parse(JSON.stringify(actor)),
    { rosterDeps: f.transport }), SecretVaultAuthorityError)
})

dbTest('user grant targets require a fresh exact-team roster and unchanged stable anchor', async t => {
  const f = await vaultAuthorityFixture(t)
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  const input = { authority, prisma: f.prisma, rosterDeps: f.transport, principalType: 'user' as const,
    principalId: f.recipient.id }
  const target = await prepareSecretGrantTarget(input)
  assert.ok(target)
  const consumed = await f.prisma.$transaction(tx => consumeSecretGrantTarget(tx, authority, target))
  assert.equal(consumed?.principalUoaSubject,
    f.recipient.uoaSub)
  assert.equal(await prepareSecretGrantTarget({ ...input, principalUoaSubject: f.stranger.uoaSub! }), null)
  f.state.targetActive = false
  assert.equal(await prepareSecretGrantTarget(input), null)
  f.state.targetActive = true
  f.state.repeatedTarget = true
  await assert.rejects(prepareSecretGrantTarget(input), SecretVaultAuthorityError)
  f.state.repeatedTarget = false
  await f.prisma.user.update({ where: { id: f.recipient.id }, data: { uoaSub: randomUUID() } })
  assert.equal(await f.prisma.$transaction(tx => consumeSecretGrantTarget(tx, authority, target)), null)
})

dbTest('a current target without a product anchor is materialized by subject only after fresh UOA admission', async t => {
  const f = await vaultAuthorityFixture(t)
  await f.prisma.user.delete({ where: { id: f.recipient.id } })
  const authority = await prepareSecretVaultAuthority(f.prisma, await f.actor(), {
    fresh: true, rosterDeps: f.transport,
  })
  const target = await prepareSecretGrantTarget({ authority, prisma: f.prisma, rosterDeps: f.transport,
    principalType: 'user', principalUoaSubject: f.recipient.uoaSub! })
  assert.ok(target)
  const principal = await f.prisma.$transaction(tx => consumeSecretGrantTarget(tx, authority, target))
  assert.ok(principal)
  assert.notEqual(principal.principalId, f.recipient.id)
  assert.deepEqual(await f.prisma.user.findUnique({ where: { id: principal.principalId },
    select: { email: true, displayName: true, avatarUrl: true, uoaSub: true } }),
  { email: null, displayName: null, avatarUrl: null, uoaSub: f.recipient.uoaSub })
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('malformed non-NULL binding and expired operation never become local authority', async t => {
  const f = await vaultAuthorityFixture(t)
  const actor = await f.actor()
  const authority = await prepareSecretVaultAuthority(f.prisma, actor, { rosterDeps: f.transport })
  const requests = f.requests.length
  for (const externalOrgId of ['', '   ']) {
    await f.prisma.organization.update({ where: { id: f.organization.id }, data: { externalOrgId } })
    await assert.rejects(prepareSecretVaultAuthority(f.prisma, actor, {
      rosterDeps: f.transport,
    }), SecretVaultAuthorityError)
  }
  assert.equal(f.requests.length, requests)
  await f.prisma.organization.update({ where: { id: f.organization.id }, data: {
    externalOrgId: f.source.actionContext.uoaIdentity!.organizationId,
  } })
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.timers.tick(30_001)
  await assert.rejects(readSecretVaultAuthority(f.prisma, authority), SecretVaultAuthorityError)
  assert.equal(f.requests.length, requests, 'an expired receipt does not silently renew itself')
})

dbTest('explicit unbound installs retain local ownership, role and revocation checks', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Isolated local vault fixture' } })
  const user = await prisma.user.create({ data: { email: null, displayName: null } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Local project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'admin' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['viewer'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const actor = (await prepareActorHumanAuthority(admission, source)).actorContext!
  const authority = await prepareSecretVaultAuthority(prisma, actor)
  assert.equal((await canManageSecretScope({ authority, prisma, scopeType: 'team', scopeId: team.id })).allowed, true)
  assert.equal((await canManageSecretScope({ authority, prisma, scopeType: 'personal' })).ownerUoaSubject, null)
  await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId: organization.id,
    userId: user.id } }, data: { role: 'member' } })
  await assert.rejects(readSecretVaultAuthority(prisma, authority), SecretVaultAuthorityError)
  const refreshedActor = (await prepareActorHumanAuthority(admission, source)).actorContext!
  const current = await prepareSecretVaultAuthority(prisma, refreshedActor)
  assert.equal((await canManageSecretScope({ authority: current, prisma, scopeType: 'team', scopeId: team.id })).allowed, false)
  await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId: organization.id,
    userId: user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(readSecretVaultAuthority(prisma, current), SecretVaultAuthorityError)
})

dbTest('a local authority rejects a binding changed to non-NULL blank before consuming local roles', async t => {
  const { prisma, queries, drainQueries } = loggedVaultPrisma()
  const organization = await prisma.organization.create({ data: { name: 'Local binding race' } })
  const user = await prisma.user.create({ data: { email: null, displayName: null } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Local anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const actor = (await prepareActorHumanAuthority(admission, source)).actorContext!
  const authority = await prepareSecretVaultAuthority(prisma, actor)
  for (const externalOrgId of ['', '   ']) {
    await prisma.organization.update({ where: { id: organization.id }, data: { externalOrgId } })
    await drainQueries()
    const start = queries.length
    await assert.rejects(readSecretVaultAuthority(prisma, authority), SecretVaultAuthorityError)
    await drainQueries()
    assert.doesNotMatch(queries.slice(start).join('\n'), /"(?:organization_members|team_members)"/)
  }
})
