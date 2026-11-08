import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { UoaDelegatedIdentitySettings } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import {
  confirmExecutorOwner, executorOwnerConfirmationNeeded,
} from '../src/services/executor-owner-confirmation.js'

const organizationId = '00000000-0000-4000-8000-000000000011'
const ownerId = '00000000-0000-4000-8000-000000000012'
const otherId = '00000000-0000-4000-8000-000000000013'
const localTeamId = '00000000-0000-4000-8000-000000000014'
const projectId = '00000000-0000-4000-8000-000000000015'
const executorId = '00000000-0000-4000-8000-000000000016'
const settings: UoaDelegatedIdentitySettings = {
  authBaseUrl: 'https://uoa.test', clientSecret: 'test secret', configUrl: 'https://nessie.test/uoa/config.jwt',
  kid: 'test', sourceDomain: 'nessie.test',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
}
const original = { organizationId: 'org-live', teamId: 'team-live', subject: 'subject-live', tokenVersion: 3 }
const payload = { org: {
  org_id: 'org-live', org_role: 'member', teams: ['team-live'],
  team_directory: [{ orgId: 'org-live', teamId: 'team-live', name: 'Live team', orgName: 'Live organisation' }],
} }

type Row = { id: string; organizationId: string; pairingOwnerUserId: string; pairingTeamId: string | null
  pairingUoaIdentity: unknown; removedAt: Date | null; status: string }
type Proof = { revokedAt: Date | null; expiresAt: Date }

/** A UOA-bound organisation (`externalOrgId`), where an owner proof is required. */
const database = (input: { row: Partial<Row>; proofs: Map<string, Proof>; externalOrgId?: string | null }) => {
  const row: Row = { id: executorId, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: 'team-live',
    pairingUoaIdentity: null, removedAt: null, status: 'online', ...input.row }
  const audits: unknown[] = []
  const matches = (where: Record<string, unknown>) => where.id === row.id && where.organizationId === row.organizationId
    && where.pairingOwnerUserId === row.pairingOwnerUserId && row.removedAt === null && row.status !== 'revoked'
  const client = {
    organization: { findUnique: async () => ({ id: organizationId,
      externalOrgId: input.externalOrgId === undefined ? 'org-live' : input.externalOrgId, name: 'Stale name' }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({ uoaSub: where.id === ownerId
      ? 'subject-live' : 'someone-else' }) },
    team: {
      findMany: async () => [{ id: localTeamId, externalTeamId: 'team-live' }],
      findFirst: async () => ({ id: localTeamId, externalTeamId: 'team-live' }),
    },
    project: { findMany: async () => [{ id: projectId, teamId: localTeamId }] },
    uoaAssuranceCredential: { findUnique: async ({ where }: { where: { id: string } }) =>
      input.proofs.get(where.id) ?? null },
    executor: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => (matches(where) ? { ...row } : null),
      findUnique: async () => ({ ...row }),
      update: async ({ data }: { data: Partial<Row> }) => Object.assign(row, data),
    },
    auditLog: { findFirst: async () => null, create: async (entry: unknown) => { audits.push(entry) } },
    $executeRaw: async () => 0,
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(client),
  }
  return { prisma: client as unknown as PrismaClient, row, audits }
}

const actorFor = (userId: string, identity?: UoaSessionIdentity) => ({
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId, teamId: localTeamId },
  actionContext: { requestId: 'req-test', ...(identity ? { uoaIdentity: identity } : {}) },
} as unknown as AuthorizedActionContext)

const live = (): Proof => ({ revokedAt: null, expiresAt: new Date(Date.now() + 600_000) })
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected

test('a computer paired before owner proofs were captured needs its owner to confirm it', async () => {
  const { prisma } = database({ row: {}, proofs: new Map() })
  assert.equal(await executorOwnerConfirmationNeeded(prisma, { organizationId, pairingUoaIdentity: null }), true)
  const spent = randomUUID()
  const stale = database({ row: {}, proofs: new Map([[spent, { revokedAt: null, expiresAt: new Date(0) }]]) })
  assert.equal(await executorOwnerConfirmationNeeded(stale.prisma, {
    organizationId, pairingUoaIdentity: { ...original, assuranceCredentialId: spent },
  }), true)
  const current = randomUUID()
  const kept = database({ row: {}, proofs: new Map([[current, live()]]) })
  assert.equal(await executorOwnerConfirmationNeeded(kept.prisma, {
    organizationId, pairingUoaIdentity: { ...original, assuranceCredentialId: current },
  }), false)
  // An install without an identity provider captures no proof and needs none.
  const local = database({ row: {}, proofs: new Map(), externalOrgId: null })
  assert.equal(await executorOwnerConfirmationNeeded(local.prisma, { organizationId, pairingUoaIdentity: null }), false)
})

test('the owner confirms a legacy computer with their live proof, checked against UOA', async t => {
  const custody = await createUoaAssuranceFixture(original, settings)
  t.after(custody.close)
  const db = database({ row: {}, proofs: new Map([[custody.identity.assuranceCredentialId, live()]]) })
  const result = await confirmExecutorOwner(db.prisma, actorFor(ownerId, custody.identity), executorId,
    custody.depsFor(payload))
  assert.deepEqual(result, { confirmed: true })
  assert.deepEqual(db.row.pairingUoaIdentity, custody.identity)
  assert.equal(db.audits.length, 1)
})

test('confirmation never replaces a live proof and refuses anyone but the owner', async t => {
  const custody = await createUoaAssuranceFixture(original, settings)
  t.after(custody.close)
  const kept = randomUUID()
  const proofs = new Map([[kept, live()], [custody.identity.assuranceCredentialId, live()]])
  const existing = { ...original, assuranceCredentialId: kept }
  const db = database({ row: { pairingUoaIdentity: existing }, proofs })
  await confirmExecutorOwner(db.prisma, actorFor(ownerId, custody.identity), executorId, custody.depsFor(payload))
  assert.deepEqual(db.row.pairingUoaIdentity, existing)
  assert.equal(db.audits.length, 0)
  const legacy = database({ row: {}, proofs })
  await assert.rejects(confirmExecutorOwner(legacy.prisma, actorFor(otherId, custody.identity), executorId,
    custody.depsFor(payload)), code('EXECUTOR_NOT_FOUND'))
  assert.equal(legacy.row.pairingUoaIdentity, null)
})

test('a session without a live proof, or in another team, cannot confirm', async t => {
  const custody = await createUoaAssuranceFixture(original, settings)
  t.after(custody.close)
  const spent = database({ row: {}, proofs: new Map() })
  await assert.rejects(confirmExecutorOwner(spent.prisma, actorFor(ownerId, custody.identity), executorId,
    custody.depsFor(payload)), code('EXECUTOR_FRESH_VERIFICATION_REQUIRED'))
  await assert.rejects(confirmExecutorOwner(spent.prisma, actorFor(ownerId), executorId,
    custody.depsFor(payload)), code('EXECUTOR_FRESH_VERIFICATION_REQUIRED'))
  const elsewhere = database({ row: { pairingTeamId: 'team-other' },
    proofs: new Map([[custody.identity.assuranceCredentialId, live()]]) })
  await assert.rejects(confirmExecutorOwner(elsewhere.prisma, actorFor(ownerId, custody.identity), executorId,
    custody.depsFor(payload)), code('SCOPE_ENTITLEMENT_DENIED'))
  assert.equal(elsewhere.row.pairingUoaIdentity, null)
})

test('a newer live UOA token epoch exposes owner confirmation before the captured proof expires', async t => {
  const custody = await createUoaAssuranceFixture({ ...original, tokenVersion: 4 }, settings)
  t.after(custody.close)
  const kept = randomUUID()
  const existing = { ...original, assuranceCredentialId: kept }
  const db = database({ row: { pairingUoaIdentity: existing }, proofs: new Map([
    [kept, live()], [custody.identity.assuranceCredentialId, live()],
  ]) })
  assert.equal(await executorOwnerConfirmationNeeded(db.prisma, db.row, custody.identity), true)
  assert.deepEqual(db.row.pairingUoaIdentity, existing, 'reading recovery status does not borrow the new proof')
  assert.equal(await executorOwnerConfirmationNeeded(db.prisma, db.row, {
    ...custody.identity, teamId: 'another-team',
  }), false)
  assert.equal(await executorOwnerConfirmationNeeded(db.prisma, db.row, {
    ...custody.identity, subject: 'another-person',
  }), false)
  await confirmExecutorOwner(db.prisma, actorFor(ownerId, custody.identity), executorId, custody.depsFor(payload))
  assert.deepEqual(db.row.pairingUoaIdentity, custody.identity)
  assert.equal(db.audits.length, 1)
  assert.equal(await executorOwnerConfirmationNeeded(db.prisma, db.row, custody.identity), false)
})
