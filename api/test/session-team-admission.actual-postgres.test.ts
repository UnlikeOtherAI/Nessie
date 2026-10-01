import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { disconnectControlPools, getAuthControl, type AdmittedAuthControl } from '@nessie/db'
import { freshTeamAuthority, withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { readOriginalSessionProtocol } from '../src/services/original-session-protocol.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; session authority PostgreSQL coverage cannot skip.`)
  return value
}

test('original session JWT admission through restricted AUTH and live UOA', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.equal(new URL(required('AUTH_CONTROL_DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const org = await fixture.organization.create({ data: { externalOrgId: `session-${randomUUID()}` } })
  const user = await fixture.user.create({ data: { uoaSub: `session-subject-${randomUUID()}` } })
  const [team, sibling] = await Promise.all(['A', 'B'].map((key) => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: `${key}-${randomUUID()}`,
  } })))
  assert.ok(team && sibling && org.externalOrgId && user.uoaSub && team.externalTeamId)
  const sid = randomUUID()
  await fixture.authSession.create({ data: {
    id: sid, userId: user.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })
  const identity = {
    subject: user.uoaSub, organizationId: org.externalOrgId, teamId: team.externalTeamId, tokenVersion: 5,
  }
  const secret = 'fixture-original-session-signing-secret'
  const issued = issueSessionToken({
    org: org.id, proj: randomUUID(), team: team.id, sub: user.id,
    sg: '0', tv: 0, providerId: 'fixture-uoa', providerType: 'uoa', roles: ['owner'], uoaIdentity: identity,
  }, secret, 300, sid)
  await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
    subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,5,'fixture-uoa',$8,now()+interval '1 hour')`,
  [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, user.uoaSub,
    createHash('sha256').update(issued.token).digest('hex')])
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' })
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa-session-fixture.example', sourceDomain: 'nessie-session-fixture.example',
    configUrl: 'https://nessie-session-fixture.example/uoa.json', clientSecret: 'fixture-uoa-domain-secret',
    kid: 'fixture-uoa-key', privateKeyPem: privateKeyPem.toString(),
  }
  let liveTeams = [team.externalTeamId, sibling.externalTeamId]
  let networkCalls = 0
  let duringRead: (() => Promise<void>) | undefined
  const admit = createSessionTeamAdmission(secret, {
    settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (input) => {
      assert.equal(new URL(String(input)).pathname, '/org/me')
      networkCalls += 1
      await duringRead?.()
      return new Response(JSON.stringify({ org: {
        org_id: org.externalOrgId, org_role: 'member', teams: liveTeams,
        team_roles: { [team.externalTeamId!]: 'admin' },
      } }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  try {
    await t.test('exact selected tuple and fresh role replace stale JWT roles without profile mirrors', async () => {
      const result = await admit(issued.token)
      assert.equal(result.authority.scope.teamId, team.id)
      assert.equal(result.authority.scope.authorityRef, sid)
      assert.equal(result.authority.scope.authorityFence, '0')
      assert.equal(result.authority.organizationRole, 'member')
      assert.equal(result.authority.teamRole, 'admin')
      assert.equal(networkCalls, 1)
      assert.equal((await fixture.user.findUniqueOrThrow({ where: { id: user.id } })).displayName, null)
      assert.equal(await fixture.organizationMember.count({ where: { organizationId: org.id } }), 0)
      await withTeamAuthority(result.authority, async () => {
        assert.equal((await result.authority.refresh()).scope.teamId, team.id)
      })
      assert.equal(networkCalls, 2)
    })
    await t.test('own protocol is exact original metadata and cannot read another SID or caller-chosen provider', async () => {
      await withTeamAuthority((await admit(issued.token)).authority, async () => {
        const cap = (await freshTeamAuthority()).control
        const protocol = await readOriginalSessionProtocol()
        assert.deepEqual(Object.keys(protocol).sort(), ['providerId', 'providerType', 'pushRegistrationVersion'])
        assert.equal(protocol.providerId, 'fixture-uoa')
        assert.equal(protocol.providerType, 'uoa')
        assert.ok(typeof protocol.pushRegistrationVersion === 'string')
        assert.match(protocol.pushRegistrationVersion, /^[1-9]\d*$/)
        assert.deepEqual(await getAuthControl().getDirectoryBinding(cap, { purpose: 'own_session_protocol' }), protocol)
        for (const extra of [{ sessionId: randomUUID() }, { teamId: sibling.id }, { providerId: 'caller-uoa' }]) {
          await assert.rejects(getAuthControl().getDirectoryBinding(cap, { purpose: 'own_session_protocol', ...extra }),
            { code: '42501' })
        }
        await assert.rejects(getAuthControl().getDirectoryBinding({ ...cap } as AdmittedAuthControl,
          { purpose: 'own_session_protocol' }))
      })
    })
    await t.test('same-human owner cannot substitute a sibling or nonexistent selected generation', async () => {
      for (const change of [{ sg: '1' }, { team: sibling.id, uoaIdentity: { ...identity, teamId: sibling.externalTeamId! } }]) {
        const invalid = issueSessionToken({ ...issued.claims, ...change }, secret, 300, sid)
        await assert.rejects(admit(invalid.token), { code: 'AUTHORITY_REVOKED' })
      }
      assert.equal(networkCalls, 4)
    })
    await t.test('membership removal refuses even while a valid local SID survives', async () => {
      liveTeams = [sibling.externalTeamId]
      await assert.rejects(admit(issued.token), { code: 'AUTHORITY_REVOKED' })
      liveTeams = [team.externalTeamId, sibling.externalTeamId]
    })
    await t.test('selection changes during the live read cannot hydrate under the stale proof', async () => {
      duringRead = async () => {
        await offline.query('UPDATE public.auth_sessions SET scope_generation=1,selected_team_id=$2 WHERE id=$1', [sid, sibling.id])
      }
      await assert.rejects(admit(issued.token), { code: 'AUTHORITY_REVOKED' })
      duringRead = undefined
      await offline.query('UPDATE public.auth_sessions SET scope_generation=0,selected_team_id=$2 WHERE id=$1', [sid, team.id])
    })
    await t.test('revocation during the live read invalidates the original refresh closure', async () => {
      const current = await admit(issued.token)
      duringRead = async () => { await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [sid]) }
      await assert.rejects(current.authority.refresh(), { code: 'AUTHORITY_REVOKED' })
      duringRead = undefined
      await assert.rejects(admit(issued.token), { code: 'AUTHORITY_REVOKED' })
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()])
  }
})
