import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { createAuthControlAdmitter, disconnectControlPools, getAuthControl,
  type AuthControlAdmission } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; original Team creation must use real PostgreSQL.`)
  return value
}
type Intent = { intentId: string; intentFence: string; expiresAt: number }

test('Team creation binds only an original administrator intent without product or session retargeting', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_api_[a-z0-9_]+$/)
  assert.equal(new URL(required('AUTH_CONTROL_DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  const restricted = new Client(required('AUTH_CONTROL_DATABASE_URL'))
  await Promise.all([offline.connect(), restricted.connect()])
  const org = await fixture.organization.create({ data: { externalOrgId: `creation-${randomUUID()}` } })
  const originalTeam = await fixture.team.create({ data: { organizationId: org.id,
    externalOrgId: org.externalOrgId, externalTeamId: `original-${randomUUID()}` } })
  const user = await fixture.user.create({ data: { uoaSub: `creator-${randomUUID()}`, superAdmin: true } })
  const sid = randomUUID()
  await fixture.authSession.create({ data: { id: sid, userId: user.id,
    selectedOrganizationId: org.id, selectedTeamId: originalTeam.id } })
  await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
    subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
  [sid, user.id, org.id, originalTeam.id, org.externalOrgId, originalTeam.externalTeamId, user.uoaSub, 'a'.repeat(64)])
  const original = (role = 'admin'): AuthControlAdmission => ({
    kind: 'interactive_session', issuerId: 'nessie.session.v1', principalId: user.id, subjectVersion: '0',
    organizationId: org.id, teamId: originalTeam.id, authorityRef: sid, authorityFence: '0',
    externalOrganizationId: org.externalOrgId, externalTeamId: originalTeam.externalTeamId,
    uoaSubject: user.uoaSub, uoaTokenVersion: '7', uoaOrganizationRole: role,
    evidenceDigest: 'b'.repeat(64), expiresAt: Date.now() + 30_000,
  })
  const admit = (value: AuthControlAdmission) => createAuthControlAdmitter({ verify: async () => value }).admit('fixture')
  const prepare = async (role = 'admin'): Promise<Intent> => getAuthControl().beginPurposeCapability(
    await admit(original(role)), { purpose: 'prepare_team_creation' },
  ) as Promise<Intent>
  const createdProof = (target: string, changes: Partial<AuthControlAdmission> = {}) => admit({
    ...original(), kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.team-create.v1',
    externalTeamId: target, evidenceDigest: 'c'.repeat(64), ...changes,
  })
  const bind = async (intent: Intent, target: string, changes: Partial<AuthControlAdmission> = {}) =>
    getAuthControl().beginPurposeCapability(await createdProof(target, changes), {
      purpose: 'bind_created_uoa_team', intentId: intent.intentId, intentFence: intent.intentFence,
    }) as Promise<{ id: string; organizationId: string; createdAt: string; callProvider: string }>
  try {
    await t.test('both live administrator roles create an empty sibling directory binding once', async () => {
      for (const role of ['owner', 'admin']) {
        const intent = await prepare(role)
        assert.match(intent.intentFence, /^[0-9a-f]{64}$/)
        assert.ok(intent.expiresAt > Date.now() && intent.expiresAt <= Date.now() + 20_000)
        const target = `created-${randomUUID()}`
        const created = await bind(intent, target)
        assert.equal(created.organizationId, org.id)
        assert.deepEqual(Object.keys(created).sort(), ['callProvider', 'createdAt', 'id', 'organizationId'])
        const team = await fixture.team.findUniqueOrThrow({ where: { id: created.id } })
        assert.equal(team.externalTeamId, target)
        assert.equal(team.name, null)
        assert.equal(await fixture.project.count({ where: { teamId: created.id } }), 0)
        assert.equal(await fixture.teamMember.count({ where: { teamId: created.id } }), 0)
        const session = await fixture.authSession.findUniqueOrThrow({ where: { id: sid } })
        assert.equal(session.selectedTeamId, originalTeam.id)
        await assert.rejects(bind(intent, target), { code: '42501' })
      }
    })
    await t.test('members, probes and caller owner tuples cannot prepare a creation intent', async () => {
      await assert.rejects(prepare('member'), { code: '42501' })
      await assert.rejects(getAuthControl().beginPurposeCapability(await admit({
        ...original(), kind: 'session_probe', uoaOrganizationRole: null,
      }), { purpose: 'prepare_team_creation' }), { code: '42501' })
      await assert.rejects(getAuthControl().beginPurposeCapability(await admit(original()), {
        purpose: 'prepare_team_creation', teamId: originalTeam.id,
      }), { code: '42501' })
    })
    await t.test('a changed original selection or SID during UOA creation prevents binding', async () => {
      const intent = await prepare()
      await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [sid])
      await assert.rejects(bind(intent, `refused-${randomUUID()}`), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET scope_generation=0,revoked_at=now() WHERE id=$1', [sid])
      await assert.rejects(bind(intent, `refused-${randomUUID()}`), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [sid])
    })
    await t.test('created proof cannot replace subject, source Team, issuer or intent fence', async () => {
      const intent = await prepare()
      const target = `created-${randomUUID()}`
      for (const changes of [{ issuerId: 'nessie.uoa.exchange.v1' }, { teamId: randomUUID() },
        { uoaSubject: `foreign-${randomUUID()}` }, { uoaOrganizationRole: 'member' }]) {
        await assert.rejects(bind(intent, target, changes), { code: '42501' })
      }
      await assert.rejects(bind({ ...intent, intentFence: 'd'.repeat(64) }, target), { code: '42501' })
      await assert.rejects(bind(intent, originalTeam.externalTeamId!), { code: '42501' })
    })
    await t.test('deliberate local creation retains explicit local membership without UOA copies', async () => {
      const localOrg = await fixture.organization.create({ data: { name: `local-${randomUUID()}` } })
      const localUser = await fixture.user.create({ data: { email: `fixture-${randomUUID()}@local.invalid` } })
      const localTeam = await fixture.team.create({ data: { organizationId: localOrg.id, name: 'original local' } })
      const localSid = randomUUID()
      await fixture.organizationMember.create({ data: { organizationId: localOrg.id, userId: localUser.id, role: 'admin' } })
      await fixture.teamMember.create({ data: { teamId: localTeam.id, userId: localUser.id, role: 'admin' } })
      await fixture.authSession.create({ data: { id: localSid, userId: localUser.id,
        selectedOrganizationId: localOrg.id, selectedTeamId: localTeam.id } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
      [localSid, localUser.id, localOrg.id, localTeam.id, 'a'.repeat(64)])
      const localCap = await admit({ ...original(), principalId: localUser.id, organizationId: localOrg.id,
        teamId: localTeam.id, authorityRef: localSid, externalOrganizationId: null, externalTeamId: null,
        uoaSubject: null, uoaTokenVersion: null, uoaOrganizationRole: 'admin' })
      await offline.query('SELECT security.install_authentication_mode(true)')
      let created: { id: string; name: string; memberCount: number }
      try {
        created = await getAuthControl().beginPurposeCapability(localCap, {
          purpose: 'create_local_team', name: 'Fresh local team',
        }) as { id: string; name: string; memberCount: number }
      } finally { await offline.query('SELECT security.install_authentication_mode(false)') }
      assert.equal(created.name, 'Fresh local team')
      assert.equal(created.memberCount, 1)
      assert.equal((await fixture.team.findUniqueOrThrow({ where: { id: created.id } })).externalTeamId, null)
      assert.equal(await fixture.project.count({ where: { teamId: created.id } }), 0)
      for (const [teamId, userId, valid] of [[created.id, localUser.id, true],
        [created.id, user.id, false], [originalTeam.id, localUser.id, false]] as const) {
        assert.equal((await offline.query(`SELECT security.valid_team_members_references(
          jsonb_build_object('team_id',$1::text,'user_id',$2::text)) AS valid`, [teamId, userId])).rows[0].valid, valid)
      }
      for (const [organizationId, userId, valid] of [[localOrg.id, localUser.id, true],
        [localOrg.id, user.id, false], [org.id, localUser.id, false]] as const) {
        assert.equal((await offline.query(`SELECT security.valid_organization_members_references(
          jsonb_build_object('organization_id',$1::text,'user_id',$2::text)) AS valid`,
        [organizationId, userId])).rows[0].valid, valid)
      }
    })
    await t.test('platform authority remains original own identity and is not an org role grant', async () => {
      assert.deepEqual(await getAuthControl().getSuperAdmin(await admit(original('member')), {}), { superAdmin: true })
      await assert.rejects(getAuthControl().getSuperAdmin(await admit(original()), { userId: randomUUID() }),
        { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [sid])
      await assert.rejects(getAuthControl().getSuperAdmin(await admit(original()), {}), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [sid])
    })
    await t.test('AUTH login cannot enumerate intents, directory rows or execute private predicates', async () => {
      assert.equal((await restricted.query('SELECT security.check_closed_catalogue($1) AS safe',
        ['nessie_auth_control'])).rows[0].safe, true)
      for (const sql of ['SELECT * FROM security.team_creation_intents', 'SELECT id FROM teams',
        "SELECT security.auth_original_personal_binding('{}'::jsonb)", 'SET ROLE nessie_auth_broker_owner']) {
        await assert.rejects(restricted.query(sql), { code: '42501' })
      }
    })
  } finally { await Promise.all([fixture.$disconnect(), offline.end(), restricted.end(), disconnectControlPools()]) }
})
