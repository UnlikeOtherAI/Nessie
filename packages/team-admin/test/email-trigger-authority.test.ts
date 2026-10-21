import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareEmailTriggerAuthority } from '../src/email-trigger-authority.js'

const organizationId = '10000000-0000-4000-8000-000000000001'
const teamId = '10000000-0000-4000-8000-000000000002'
const userId = '10000000-0000-4000-8000-000000000003'
const viewer = { organizationId, teamId, userId, isManager: true }
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString() }

const fixture = async () => {
  const identity = { organizationId: 'uoa-org', teamId: 'uoa-team', subject: 'subject', tokenVersion: 4,
    assuranceCredentialId: randomUUID() }
  let locked = false, requests = 0, revokedAt: Date | null = null, now = Date.now(), outage = false
  let custodyExpiresAt = new Date(now + 600_000)
  let teams = ['uoa-team']
  const row = () => ({ ...identity, id: identity.assuranceCredentialId,
    clientDomain: settings.sourceDomain, revokedAt,
    expiresAt: custodyExpiresAt,
    ...encryptWithKeyRing(toEncryptionKeyRing('email-original-proof'), 'uoa.assurance', 'original-ref') })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    user: { findUnique: async () => ({ uoaSub: 'subject' }) },
    productAccountLink: { findUnique: async () => { throw new Error('No latest-login adoption') } },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' }),
      findMany: async () => teams.includes('uoa-team') ? [{ id: teamId }] : [] },
    uoaAssuranceCredential: { findUnique: async () => row() }, $queryRaw: async () => [row()],
    organizationMember: { findUnique: async () => { throw new Error('No bound local role authority') } },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, 'email-original-proof'),
    resolveHost: async () => ['8.8.8.8'], fetchImpl: async (url: URL) => {
      assert.equal(locked, false, 'No HTTP under the write lock'); requests++
      if (outage) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate'
        ? { ok: true, active: true, assurance_id: identity.assuranceCredentialId, method: 'sso',
            policy_generation: 1, expires_at: new Date(now + 600_000).toISOString(),
            recheck_by: new Date(now + 60_000).toISOString() }
        : { org: { org_id: 'uoa-org', org_role: 'member', teams, team_roles: { 'uoa-team': 'member' } } }))
    } }, () => now)
  const original = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId },
    actionContext: { effectiveUserId: userId, uoaIdentity: identity } } as AuthorizedActionContext
  const actor = (await prepareActorHumanAuthority(admission, original)).actorContext!
  assert.ok(actor)
  return { prisma, actor, original, requests: () => requests, lock: () => { locked = true },
    revoke: () => { revokedAt = new Date() }, expireCustody: () => { custodyExpiresAt = new Date(now - 1) },
    expire: () => { now += 60_001 },
    withdrawTeam: () => { teams = [] }, outage: () => { outage = true } }
}

test('email setup consumes original custody under the lock without HTTP or captured admin roles', async () => {
  const h = await fixture()
  const authority = await prepareEmailTriggerAuthority(h.prisma, viewer, h.actor)
  const requests = h.requests(); h.lock()
  assert.equal((await authority.viewer(h.prisma))?.isManager, false)
  assert.equal((await authority.viewer(h.prisma))?.uoaMembershipVerified, true)
  assert.equal((await authority.decision(h.prisma)).status, 'allowed')
  h.revoke()
  assert.equal(await authority.viewer(h.prisma), null)
  assert.equal(h.requests(), requests)
})

test('a healthy successor sign-in cannot revive the prepared original email authority', async () => {
  const old = await fixture(), successor = await fixture()
  const authority = await prepareEmailTriggerAuthority(old.prisma, viewer, old.actor)
  old.revoke()
  const current = await prepareEmailTriggerAuthority(successor.prisma, viewer, successor.actor)
  assert.ok(await current.viewer(successor.prisma))
  assert.equal(await authority.viewer(old.prisma), null)
  assert.equal(await authority.viewer(successor.prisma), null, 'a new store cannot replace captured custody')
})

test('expired, raw and serialized email receipts cannot authorize setup', async () => {
  const h = await fixture()
  const authority = await prepareEmailTriggerAuthority(h.prisma, viewer, h.actor)
  h.expire(); h.lock()
  assert.equal(await authority.viewer(h.prisma), null)
  await assert.rejects(prepareEmailTriggerAuthority(h.prisma, viewer, h.original), /no longer available/)
  await assert.rejects(prepareEmailTriggerAuthority(h.prisma, viewer,
    JSON.parse(JSON.stringify(h.actor))), /no longer available/)
})

test('fresh selected-team withdrawal and authority outage refuse email setup', async () => {
  const withdrawn = await fixture(); withdrawn.expire(); withdrawn.withdrawTeam()
  await assert.rejects(prepareEmailTriggerAuthority(withdrawn.prisma, viewer, withdrawn.actor), /no longer available/)
  const unavailable = await fixture(); unavailable.expire(); unavailable.outage()
  await assert.rejects(prepareEmailTriggerAuthority(unavailable.prisma, viewer, unavailable.actor),
    /could not be checked/)
})


test('custody expiry refuses an otherwise fresh email setup receipt under its write lock', async () => {
  const h = await fixture()
  const authority = await prepareEmailTriggerAuthority(h.prisma, viewer, h.actor)
  h.expireCustody(); h.lock()
  assert.equal(await authority.viewer(h.prisma), null)
})
