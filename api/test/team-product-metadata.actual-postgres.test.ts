import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { createAuthControlAdmitter, disconnectControlPools, getAuthControl,
  TeamScopeError, type AuthControlAdmission, type AdmittedAuthControl } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; original Team metadata proof cannot skip.`)
  return value
}

test('fixed product metadata preserves original real Team and deliberate local identity on PostgreSQL', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_api_[a-z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const org = await fixture.organization.create({ data: { externalOrgId: `metadata-${randomUUID()}` } })
  const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
  } })))
  const user = await fixture.user.create({ data: { uoaSub: randomUUID() } })
  const sid = randomUUID()
  await fixture.authSession.create({ data: { id: sid, userId: user.id,
    selectedOrganizationId: org.id, selectedTeamId: teams[0]!.id } })
  await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
    subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
  [sid, user.id, org.id, teams[0]!.id, org.externalOrgId, teams[0]!.externalTeamId, user.uoaSub, 'a'.repeat(64)])
  const source = (changes: Partial<AuthControlAdmission> = {}): AuthControlAdmission => ({
    kind: 'interactive_session', issuerId: 'nessie.session.v1', principalId: user.id, subjectVersion: '0',
    organizationId: org.id, teamId: teams[0]!.id, authorityRef: sid, authorityFence: '0',
    externalOrganizationId: org.externalOrgId, externalTeamId: teams[0]!.externalTeamId,
    uoaSubject: user.uoaSub, uoaTokenVersion: '7', uoaOrganizationRole: 'member',
    evidenceDigest: 'b'.repeat(64), expiresAt: Date.now() + 30_000, ...changes,
  })
  const admit = (value: AuthControlAdmission) => createAuthControlAdmitter({ verify: async () => value }).admit(null)
  const read = async (changes: Partial<AuthControlAdmission> = {}, input = {}) =>
    getAuthControl().readCurrentTeamProductMetadata(await admit(source(changes)), input)
  try {
    await t.test('the fixed current projection has four product fields and no hosted labels or profiles', async () => {
      const result = await read()
      assert.deepEqual(Object.keys(result as object).sort(), ['callProvider', 'createdAt', 'id', 'organizationId'])
      assert.deepEqual(result, { id: teams[0]!.id, organizationId: org.id,
        createdAt: teams[0]!.createdAt.toISOString(), callProvider: 'google_meet' })
      assert.equal(await fixture.teamMember.count({ where: { teamId: { in: teams.map((row) => row.id) } } }), 0)
      await assert.rejects(getAuthControl().getLocalDirectoryProfile(await admit(source()),
        { purpose: 'own_local_profile' }), { code: '42501' })
    })
    await t.test('input tuples, probes and a sibling binding cannot change the original source', async () => {
      for (const input of [{ teamId: teams[1]!.id }, { organizationId: org.id }, { purpose: 'all_teams' }]) {
        await assert.rejects(read({}, input), { code: '42501' })
      }
      for (const changes of [{ kind: 'session_probe' as const, uoaOrganizationRole: null }, { teamId: teams[1]!.id },
        { externalTeamId: teams[1]!.externalTeamId }, { authorityRef: randomUUID() },
        { authorityFence: '1' }, { principalId: randomUUID() }]) {
        await assert.rejects(read(changes), { code: '42501' })
      }
      const cap = await admit(source())
      await assert.rejects(getAuthControl().readCurrentTeamProductMetadata(
        { ...cap } as AdmittedAuthControl, {}), TeamScopeError)
    })
    await t.test('selection changes and revoked original SID refuse without choosing another session', async () => {
      await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [sid])
      await assert.rejects(read(), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET scope_generation=0,revoked_at=now() WHERE id=$1', [sid])
      await assert.rejects(read(), { code: '42501' })
      await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [sid])
      await read()
    })
    await t.test('own local profile is explicit, exact-person and excludes product stars', async () => {
      const localOrg = await fixture.organization.create({ data: {} })
      const localTeam = await fixture.team.create({ data: { organizationId: localOrg.id, name: 'Local Team' } })
      const localUser = await fixture.user.create({ data: { email: `local-${randomUUID()}@example.test`,
        displayName: 'Local Person', preferences: { language: 'cs', starred: [{ type: 'project', id: randomUUID() }] } } })
      await fixture.organizationMember.create({ data: { organizationId: localOrg.id, userId: localUser.id, role: 'admin' } })
      await fixture.teamMember.create({ data: { teamId: localTeam.id, userId: localUser.id, role: 'member' } })
      const localSid = randomUUID()
      await fixture.authSession.create({ data: { id: localSid, userId: localUser.id,
        selectedOrganizationId: localOrg.id, selectedTeamId: localTeam.id } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
      [localSid, localUser.id, localOrg.id, localTeam.id, 'c'.repeat(64)])
      const local = () => admit(source({ principalId: localUser.id, organizationId: localOrg.id, teamId: localTeam.id,
        authorityRef: localSid, externalOrganizationId: null, externalTeamId: null,
        uoaSubject: null, uoaTokenVersion: null, uoaOrganizationRole: null }))
      await offline.query('SELECT security.install_authentication_mode(true)')
      try {
        assert.deepEqual(await getAuthControl().readCurrentTeamProductMetadata(await local(), {}), {
        id: localTeam.id, organizationId: localOrg.id, createdAt: localTeam.createdAt.toISOString(), callProvider: 'google_meet',
        })
        assert.deepEqual(await getAuthControl().getLocalDirectoryProfile(await local(), { purpose: 'own_local_profile' }), {
        id: localUser.id, email: localUser.email, displayName: localUser.displayName,
        preferences: { language: 'cs' }, avatarUrl: null, avatarAttachmentId: null, pronouns: null,
        })
        await assert.rejects(getAuthControl().getLocalDirectoryProfile(await local(),
        { purpose: 'own_local_profile', userId: user.id }), { code: '42501' })
        await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [localSid])
        await assert.rejects(getAuthControl().getLocalDirectoryProfile(await local(),
        { purpose: 'own_local_profile' }), { code: '42501' })
      } finally { await offline.query('SELECT security.install_authentication_mode(false)') }
    })
    await t.test('raw Team metadata and private original-source helpers are unavailable to all login classes', async () => {
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(required(variable))
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT id FROM public.teams'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.auth_live_team_control()'), { code: '42501' })
          await assert.rejects(client.query("SELECT security.auth_read_current_team_product_metadata('{}'::jsonb)"),
            { code: '42501' })
        } finally { await client.end() }
      }
    })
  } finally { await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()]) }
})
