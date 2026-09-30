import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { createAuthControlAdmitter, disconnectControlPools, getAuthControl, type AuthControlAdmission } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; family-purpose PostgreSQL checks cannot skip.`)
  return value
}
type Receipt = { id: string; fence: string; familyId: string; familyGeneration: number; predecessorHash: string;
  identity: { subject: string; organizationId: string; teamId: string; tokenVersion: number };
  encrypted: { ciphertext: string; iv: string; authTag: string } }

test('fixed family leases preserve original recipient and team authority on PostgreSQL', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_api_[a-z0-9_]+$/)
  assert.equal(new URL(required('AUTH_CONTROL_DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  const auth = new Client(required('AUTH_CONTROL_DATABASE_URL'))
  const serving = new Client(required('DATABASE_URL'))
  await Promise.all([offline.connect(), auth.connect(), serving.connect()])
  const org = await fixture.organization.create({ data: { externalOrgId: `family-org-${randomUUID()}` } })
  const [a, b] = await Promise.all(['a', 'b'].map((key) => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: `${key}-${randomUUID()}`,
  } })))
  assert.ok(a && b && org.externalOrgId && a.externalTeamId)
  const establish = async (name: string) => {
    const user = await fixture.user.create({ data: { uoaSub: `${name}-${randomUUID()}` } })
    const sid = randomUUID()
    const familyId = randomUUID()
    const tokenId = randomUUID()
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: a.id } })
    await fixture.refreshToken.create({ data: { id: tokenId, userId: user.id, familyId, sessionId: sid,
      providerId: 'fixture-uoa', providerType: 'uoa', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } })
    await fixture.uoaSessionCredential.create({ data: { familyId, userId: user.id, providerId: 'fixture-uoa',
      subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: a.externalTeamId!, tokenVersion: 7,
      configUrl: 'https://family-fixture.example/uoa.json', refreshTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      refreshTokenCiphertext: `encrypted-${name}`, refreshTokenIv: '1'.repeat(24), refreshTokenAuthTag: '2'.repeat(32),
      refreshTokenExpiresAt: new Date(Date.now() + 3600_000), lastLocalTokenId: tokenId } })
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
    [sid, user.id, org.id, a.id, org.externalOrgId, a.externalTeamId, user.uoaSub, '3'.repeat(64)])
    const original = (): AuthControlAdmission => ({ kind: 'interactive_session', issuerId: 'nessie.session.v1',
      principalId: user.id, subjectVersion: '0', organizationId: org.id, teamId: a.id, authorityRef: sid,
      authorityFence: '0', externalOrganizationId: org.externalOrgId, externalTeamId: a.externalTeamId,
      uoaSubject: user.uoaSub, uoaTokenVersion: '7', uoaOrganizationRole: 'member',
      evidenceDigest: '4'.repeat(64), expiresAt: Date.now() + 30_000 })
    return { user, sid, familyId, original }
  }
  const author = await establish('author')
  const recipient = await establish('recipient')
  const admit = async (value: AuthControlAdmission) => createAuthControlAdmitter({ verify: async () => value }).admit('fixture')
  const begin = async () => getAuthControl().beginPurposeCapability(await admit(author.original()), {
    purpose: 'own_uoa_personal_settings',
  }) as Promise<Receipt | null>
  const successor = async (receipt: Receipt, changes: Partial<AuthControlAdmission> = {}) => admit({
    kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.family-use.v1', authorityRef: receipt.id, authorityFence: receipt.fence,
    externalOrganizationId: receipt.identity.organizationId, externalTeamId: receipt.identity.teamId,
    uoaSubject: receipt.identity.subject, uoaTokenVersion: String(receipt.identity.tokenVersion),
    evidenceDigest: '5'.repeat(64), expiresAt: Date.now() + 30_000, ...changes,
  })
  const consume = async (receipt: Receipt, changes: Partial<AuthControlAdmission> = {}, purpose = 'own_uoa_personal_settings') =>
    getAuthControl().consumePurposeCapability(await successor(receipt, changes), {
      purpose, receiptId: receipt.id, receiptFence: receipt.fence, refreshTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      encrypted: { ciphertext: `successor-${randomUUID()}`, iv: '6'.repeat(24), authTag: '7'.repeat(32) },
      refreshTokenExpiresAt: Date.now() + 3600_000,
    })
  const releaseFixtureLeases = async () => offline.query(`UPDATE security.uoa_family_use_receipts SET expires_at=now()-interval '1 second'
    WHERE user_id IN ($1,$2)`, [author.user.id, recipient.user.id])
  try {
    await t.test('own original SID resolves only its coupled encrypted family and one bounded lease', async () => {
      const receipt = await begin()
      assert.ok(receipt)
      assert.equal(receipt.familyId, author.familyId)
      assert.equal(receipt.encrypted.ciphertext, 'encrypted-author')
      assert.equal(receipt.identity.subject, author.user.uoaSub)
      assert.equal(await begin(), null)
      assert.deepEqual(await consume(receipt), { consumed: true, familyGeneration: 1 })
      await assert.rejects(consume(receipt), { code: '42501' })
      assert.deepEqual(await getAuthControl().beginPurposeCapability(await admit(author.original()), {
        purpose: 'own_uoa_personal_settings', receiptId: receipt.id, receiptFence: receipt.fence,
      }), { confirmed: true })
      const stored = await fixture.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: author.familyId } })
      assert.equal(stored.generation, 1)
    })
    await t.test('input owner injection and another issuer purpose cannot replace family state', async () => {
      await assert.rejects(getAuthControl().beginPurposeCapability(await admit(author.original()), {
        purpose: 'own_uoa_personal_settings', userId: recipient.user.id,
      }), { code: '42501' })
      await assert.rejects(getAuthControl().beginPurposeCapability(await admit(author.original()), {
        purpose: 'own_uoa_personal_settings', organizationId: org.id,
      }), { code: '42501' })
      const receipt = await begin()
      assert.ok(receipt)
      await assert.rejects(consume(receipt, { issuerId: 'nessie.uoa.exchange.v1' }), { code: '42501' })
      await assert.rejects(consume(receipt, { uoaSubject: recipient.user.uoaSub }), { code: '42501' })
      await assert.rejects(consume(receipt, { externalTeamId: b.externalTeamId }), { code: '42501' })
      await releaseFixtureLeases()
    })
    await t.test('switch or revocation during network refuses the original successor CAS', async () => {
      const receipt = await begin()
      assert.ok(receipt)
      await offline.query('UPDATE public.auth_sessions SET scope_generation=1,selected_team_id=$2 WHERE id=$1', [author.sid, b.id])
      await assert.rejects(consume(receipt), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET scope_generation=0,selected_team_id=$2 WHERE id=$1', [author.sid, a.id])
      await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [author.sid])
      await assert.rejects(consume(receipt), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [author.sid])
      await releaseFixtureLeases()
    })
    await t.test('another family rotation after capture cannot overwrite the new encrypted successor', async () => {
      const receipt = await begin()
      assert.ok(receipt)
      await offline.query('UPDATE public.uoa_session_credentials SET generation=generation+1 WHERE family_id=$1', [author.familyId])
      await assert.rejects(consume(receipt), { code: '42501' })
      await releaseFixtureLeases()
    })
    await t.test('recipient settings require that recipient own registered SID/family and selected team', async () => {
      const cap = await admit(author.original())
      assert.equal(await getAuthControl().beginPurposeCapability(cap, {
        purpose: 'push_recipient_personal_settings', userId: recipient.user.id,
      }), null)
      const endpoint = await fixture.webPushSubscription.create({ data: { organizationId: org.id,
        userId: recipient.user.id, endpoint: `https://push-fixture.example/${randomUUID()}`,
        p256dh: 'fixture-public-key', auth: 'fixture-subscription-auth' } })
      const endpointId = endpoint.id
      await offline.query(`INSERT INTO security.push_registration_bindings(endpoint_kind,endpoint_id,installation_ref,
        organization_id,team_id,user_id,session_id,scope_generation,family_id,selection_generation,handoff_generation)
        VALUES('web',$1,'fixture-browser',$2,$3,$4,$5,0,$6,$7,1)`,
      [endpointId, org.id, a.id, recipient.user.id, recipient.sid, recipient.familyId, '8'.repeat(64)])
      const receipt = await getAuthControl().beginPurposeCapability(cap, {
        purpose: 'push_recipient_personal_settings', userId: recipient.user.id,
      }) as Receipt
      assert.ok(receipt)
      assert.equal(receipt.familyId, recipient.familyId)
      assert.equal(receipt.encrypted.ciphertext, 'encrypted-recipient')
      assert.equal(receipt.identity.subject, recipient.user.uoaSub)
      await offline.query('UPDATE security.push_registration_bindings SET selection_generation=$2 WHERE endpoint_id=$1',
        [endpointId, '9'.repeat(64)])
      await assert.rejects(consume(receipt, {}, 'push_recipient_personal_settings'), { code: '42501' })
      await releaseFixtureLeases()
      await offline.query('UPDATE public.auth_sessions SET scope_generation=1,selected_team_id=$2 WHERE id=$1', [recipient.sid, b.id])
      assert.equal(await getAuthControl().beginPurposeCapability(await admit(author.original()), {
        purpose: 'push_recipient_personal_settings', userId: recipient.user.id,
      }), null)
    })
    await t.test('serving and AUTH login roles have no private table, raw handle or helper access', async () => {
      for (const client of [auth, serving]) {
        for (const sql of ['SELECT * FROM security.push_registration_bindings', 'SELECT * FROM security.uoa_family_use_receipts',
          'SELECT refresh_token_ciphertext FROM public.uoa_session_credentials',
          "SELECT security.auth_family_request_active('{}'::jsonb)"]) {
          await assert.rejects(client.query(sql), { code: '42501' })
        }
      }
      const stored = await fixture.user.findUniqueOrThrow({ where: { id: recipient.user.id } })
      assert.equal(stored.preferences, null)
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), auth.end(), serving.end(), disconnectControlPools()])
  }
})
