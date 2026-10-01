import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'

import { disconnectControlPools, disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createPersonalSettingsRelay, encryptWithKeyRing, withTeamAuthority,
  type EncryptionKeyRing, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../../../../api/src/auth/session.js'
import { createSessionTeamAdmission } from '../../../../api/src/services/session-team-admission.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; original notification PostgreSQL proof cannot skip.`)
  return value
}
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Real AUTH212 family, session and push registration setup; only UOA's network is deterministic. */
export const notificationRecipientFixture = async (options: {
  mode?: 'uoa' | 'local'; registerRecipient?: boolean; contentConnections?: number
} = {}) => {
  const local = options.mode === 'local'
  const url = required('MIGRATION_DATABASE_URL')
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_[a-z0-9_]+$/)
  assert.equal(new URL(required('AUTH_CONTROL_DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  try {
  const org = await fixture.organization.create({ data: local
    ? {} : { externalOrgId: `recipient-org-${randomUUID()}` } })
  const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: { organizationId: org.id,
    ...(local ? {} : { externalOrgId: org.externalOrgId, externalTeamId: `recipient-team-${randomUUID()}` }) } })))
  for (const selected of teams) await offline.query(`INSERT INTO security.audit_v2_anchors
    (organization_id,team_id,chain_version,anchor_digest)
    VALUES($1,$2,2,encode(public.digest($3::text,'sha256'),'hex'))`, [org.id, selected.id, randomUUID()])
  const team = teams[0]!
  const keyRing: EncryptionKeyRing = { activeVersion: 'fixture', keys: { fixture: 'recipient-fixture-encryption-root' } }
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa-recipient-fixture.example', sourceDomain: 'nessie-recipient-fixture.example',
    configUrl: 'https://nessie-recipient-fixture.example/uoa.json', clientSecret: 'fixture-domain-secret', kid: 'fixture',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  type Person = { subject: string; sid: string; userId: string; familyId: string;
    refreshToken: string; teamId: string; externalTeamId: string }
  const people: Person[] = []
  const secret = 'fixture-original-recipient-session-secret'
  const establish = async (name: string, selectedTeam = team, existing?: { id: string; uoaSub: string | null }) => {
    const subject = existing?.uoaSub ?? `${name}-${randomUUID()}`
    const user = existing ?? await fixture.user.create({ data: local ? {} : { uoaSub: subject } })
    const sid = randomUUID(), familyId = randomUUID(), tokenId = randomUUID()
    const refreshToken = `fixture-refresh-${randomUUID()}`
    const encrypted = encryptWithKeyRing(keyRing, 'uoa.refresh', refreshToken)
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: selectedTeam.id } })
    await fixture.refreshToken.create({ data: { id: tokenId, userId: user.id, familyId, sessionId: sid,
      providerId: local ? 'fixture-local' : 'fixture-uoa', providerType: local ? 'local-bootstrap' : 'uoa',
      tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } })
    if (!local) await fixture.uoaSessionCredential.create({ data: { familyId, userId: user.id, providerId: 'fixture-uoa', subject,
      organizationId: org.externalOrgId!, teamId: selectedTeam.externalTeamId!, tokenVersion: 7,
      configUrl: settings.configUrl, refreshTokenHash: createHash('sha256').update(refreshToken).digest('hex'),
      refreshTokenCiphertext: encrypted.ciphertext, refreshTokenIv: encrypted.iv,
      refreshTokenAuthTag: encrypted.authTag, refreshTokenExpiresAt: new Date(Date.now() + 3600_000),
      lastLocalTokenId: tokenId } })
    if (local) {
      await fixture.organizationMember.upsert({ where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
        create: { organizationId: org.id, userId: user.id, role: name === 'author' ? 'owner' : 'admin' }, update: {} })
      await fixture.teamMember.upsert({ where: { teamId_userId: { teamId: selectedTeam.id, userId: user.id } },
        create: { teamId: selectedTeam.id, userId: user.id, role: 'member' }, update: {} })
    }
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '1 hour')`,
    [sid, user.id, org.id, selectedTeam.id, org.externalOrgId, selectedTeam.externalTeamId, local ? null : subject,
      local ? null : 7, local ? 'fixture-local' : 'fixture-uoa', 'a'.repeat(64)])
    const issued = issueSessionToken({ org: org.id, team: selectedTeam.id, proj: randomUUID(), sub: user.id,
      tv: 0, sg: '0', roles: ['member'], providerId: local ? 'fixture-local' : 'fixture-uoa',
      providerType: local ? 'local-bootstrap' : 'uoa', ...(local ? {} : { uoaIdentity: { subject,
        organizationId: org.externalOrgId!, teamId: selectedTeam.externalTeamId!, tokenVersion: 7 },
      }),
    }, secret, 300, sid)
    const person = { subject, sid, userId: user.id, familyId, refreshToken,
      teamId: selectedTeam.id, externalTeamId: selectedTeam.externalTeamId! }
    people.push(person)
    return { ...person, user, issued }
  }
  const author = await establish('author'), recipient = await establish('recipient')
  let recipientRole = 'admin'
  const deps = { resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (request: unknown, init?: RequestInit) => {
      assert.equal(local, false, 'An explicit local source cannot make a UOA identity request.')
      const path = new URL(String(request)).pathname
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('authorization'), `Bearer ${createHash('sha256')
        .update(settings.sourceDomain + settings.clientSecret).digest('hex')}`)
      if (path === '/org/me') {
        const assertion = headers.get('x-uoa-subject-assertion')!
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) as { sub: string }
        const person = people.find((entry) => entry.subject === claims.sub)
        assert.ok(person)
        const memberships = [...new Set(people.filter((entry) => entry.subject === claims.sub)
          .map((entry) => entry.externalTeamId))]
        return Response.json({ org: { org_id: org.externalOrgId,
          org_role: claims.sub === author.subject ? 'owner' : recipientRole,
          teams: memberships, team_roles: Object.fromEntries(memberships.map((id) => [id, 'member'])) } })
      }
      if (path === '/auth/token') {
        const body = JSON.parse(String(init?.body)) as { grant_type: string; refresh_token: string }
        assert.equal(body.grant_type, 'refresh_token')
        const person = people.find((entry) => entry.refreshToken === body.refresh_token)
        assert.ok(person)
        const accessToken = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: person.subject, tv: 7,
          domain: settings.sourceDomain, client_id: createHash('sha256')
            .update(settings.sourceDomain + settings.clientSecret).digest('hex'),
          email: `${person.userId}@fixture.example`, name: `Live ${person.userId}`,
          active: { orgId: org.externalOrgId, teamId: person.externalTeamId },
        })}.fixtureSignature`
        person.refreshToken = `fixture-successor-${randomUUID()}`
        return Response.json({ token_type: 'Bearer', access_token: accessToken, refresh_token: person.refreshToken,
          expires_in: 300, refresh_token_expires_in: 3600 })
      }
      assert.equal(path, '/settings/me/global')
      return Response.json({ ok: true, namespace: 'global', settings: { pushEnabled: true, locale: 'cs' } })
    } }
  const admit = createSessionTeamAdmission(secret, local ? { uoaConfigured: false } : { ...deps, settings, uoaConfigured: true })
  const relay = createPersonalSettingsRelay({ keyRing, settings: local ? null : settings, deps })
  const runAs = async <T>(person: { issued: { token: string } }, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(person.issued.token)).authority, async () => await body())
  const register = async (person: Person) => {
    const endpoint = await fixture.webPushSubscription.create({ data: { organizationId: org.id,
      userId: person.userId, endpoint: `https://push-recipient-fixture.example/${randomUUID()}`,
      p256dh: 'fixture-public-key', auth: 'fixture-public-auth' } })
    await offline.query(`INSERT INTO security.push_registration_bindings(endpoint_kind,endpoint_id,installation_ref,
      organization_id,team_id,user_id,session_id,scope_generation,family_id,selection_generation,handoff_generation)
      VALUES('web',$1,$2,$3,$4,$5,$6,0,$7,$8,1)`,
    [endpoint.id, `fixture-browser-${endpoint.id}`, org.id, person.teamId, person.userId,
      person.sid, person.familyId, 'b'.repeat(64)])
  }
  if (options.registerRecipient !== false) await register(recipient)
  const db = getPrismaClient({ connectionLimit: options.contentConnections ?? 1, log: [] })
  const close = async () => {
    try {
      await disconnectPrismaClient()
      await offline.query('DELETE FROM security.uoa_family_use_receipts WHERE organization_id=$1', [org.id])
      await offline.query('DELETE FROM security.push_registration_bindings WHERE organization_id=$1', [org.id])
      await offline.query('DELETE FROM security.source_capture_permits WHERE organization_id=$1', [org.id])
      await offline.query('DELETE FROM security.source_authority_grants WHERE organization_id=$1', [org.id])
      await offline.query('DELETE FROM security.session_authority_bindings WHERE organization_id=$1', [org.id])
      await fixture.agent.deleteMany({ where: { organizationId: org.id } })
      await fixture.auditLog.deleteMany({ where: { organizationId: org.id } })
      await fixture.webPushSubscription.deleteMany({ where: { organizationId: org.id } })
      const userIds = [...new Set(people.map((person) => person.userId))]
      await fixture.uoaSessionCredential.deleteMany({ where: { userId: { in: userIds } } })
      await fixture.refreshToken.deleteMany({ where: { userId: { in: userIds } } })
      await fixture.authSession.deleteMany({ where: { userId: { in: userIds } } })
      if (local) {
        await fixture.teamMember.deleteMany({ where: { userId: { in: userIds } } })
        await fixture.organizationMember.deleteMany({ where: { organizationId: org.id } })
      }
      await fixture.team.deleteMany({ where: { organizationId: org.id } })
      await offline.query('DELETE FROM security.audit_v2_anchors WHERE organization_id=$1', [org.id])
      await fixture.organization.delete({ where: { id: org.id } })
      await fixture.user.deleteMany({ where: { id: { in: userIds } } })
    } finally {
      await Promise.all([disconnectPrismaClient(), fixture.$disconnect(), offline.end(), disconnectControlPools()])
    }
  }
  return { author, recipient, teams, org, fixture, db, offline, relay, establish, register, runAs,
    settings, deps, keyRing, local,
    run: <T>(body: () => Promise<T>) => runAs(author, body),
    setRecipientRole: (value: string) => { recipientRole = value }, close }
  } catch (error) {
    await Promise.allSettled([fixture.$disconnect(), offline.end(), disconnectControlPools(), disconnectPrismaClient()])
    throw error
  }
}
