import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { disconnectControlPools, getAuthControl, refreshAdmittedTeamScope,
  requireAdmittedTeamScope, withAdmittedTeamScope } from '@nessie/db'
import { createPersonalSettingsRelay, encryptWithKeyRing, withTeamAuthority,
  withoutTeamAuthority, type EncryptionKeyRing, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; the real PostgreSQL settings relay cannot skip.`)
  return value
}
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

test('personal settings use the recipient own issuer-bound family through fixed AUTH', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_api_[a-z0-9_]+$/)
  assert.equal(new URL(required('AUTH_CONTROL_DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const org = await fixture.organization.create({ data: { externalOrgId: `relay-org-${randomUUID()}` } })
  const team = await fixture.team.create({ data: { organizationId: org.id,
    externalOrgId: org.externalOrgId, externalTeamId: `relay-team-${randomUUID()}` } })
  const keyRing: EncryptionKeyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-purpose-encryption-root' } }
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa-relay-fixture.example', sourceDomain: 'nessie-relay-fixture.example',
    configUrl: 'https://nessie-relay-fixture.example/uoa.json', clientSecret: 'fixture-domain-secret', kid: 'fixture-kid',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  const people = new Map<string, { subject: string; sid: string; userId: string;
    familyId: string; refreshToken: string }>()
  const secret = 'fixture-relay-nessie-session-secret'
  const establish = async (name: string) => {
    const subject = `${name}-${randomUUID()}`
    const user = await fixture.user.create({ data: { uoaSub: subject } })
    const sid = randomUUID()
    const familyId = randomUUID()
    const tokenId = randomUUID()
    const refreshToken = `fixture-refresh-${randomUUID()}`
    const encrypted = encryptWithKeyRing(keyRing, 'uoa.refresh', refreshToken)
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    await fixture.refreshToken.create({ data: { id: tokenId, userId: user.id, familyId, sessionId: sid,
      providerId: 'fixture-uoa', providerType: 'uoa', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } })
    await fixture.uoaSessionCredential.create({ data: { familyId, userId: user.id, providerId: 'fixture-uoa', subject,
      organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7, configUrl: settings.configUrl,
      refreshTokenHash: createHash('sha256').update(refreshToken).digest('hex'), refreshTokenCiphertext: encrypted.ciphertext,
      refreshTokenIv: encrypted.iv, refreshTokenAuthTag: encrypted.authTag,
      refreshTokenExpiresAt: new Date(Date.now() + 3600_000), lastLocalTokenId: tokenId } })
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
    [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, subject, 'a'.repeat(64)])
    const issued = issueSessionToken({ org: org.id, team: team.id, proj: randomUUID(), sub: user.id, tv: 0, sg: '0',
      roles: ['member'], providerId: 'fixture-uoa', providerType: 'uoa', uoaIdentity: { subject,
        organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7 },
    }, secret, 300, sid)
    people.set(subject, { subject, sid, userId: user.id, familyId, refreshToken })
    return { subject, sid, user, familyId, issued }
  }
  const author = await establish('author')
  const recipient = await establish('recipient')
  let globalSettings: Record<string, unknown> = { pushEnabled: false, pushShowMessagePreviews: false, locale: 'cs' }
  let refreshSubject: string | undefined
  let settingsSubject: string | undefined
  let driftTeam = false
  let excludedSubject: string | undefined
  let afterSettings: (() => Promise<void>) | undefined
  let recipientRole = 'admin'
  let afterRecipientAdmissionRead: (() => Promise<void>) | undefined
  let admitRecipientAfterSettings = false
  const deps = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (request: unknown, init?: RequestInit) => {
    const path = new URL(String(request)).pathname
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('authorization'), `Bearer ${createHash('sha256')
      .update(settings.sourceDomain + settings.clientSecret).digest('hex')}`)
    if (path === '/org/me') {
      const assertion = headers.get('x-uoa-subject-assertion')!
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) as { sub: string }
      assert.ok(people.has(claims.sub))
      if (claims.sub === recipient.subject && admitRecipientAfterSettings) await afterRecipientAdmissionRead?.()
      return Response.json({ org: { org_id: org.externalOrgId,
        org_role: claims.sub === author.subject ? 'owner' : recipientRole,
        teams: claims.sub === excludedSubject ? [] : [team.externalTeamId],
        team_roles: { [team.externalTeamId!]: 'member' } } })
    }
    if (path === '/auth/token') {
      const body = JSON.parse(String(init?.body)) as { grant_type: string; refresh_token: string }
      assert.equal(body.grant_type, 'refresh_token')
      const person = [...people.values()].find((entry) => entry.refreshToken === body.refresh_token)
      assert.ok(person)
      refreshSubject = person.subject
      const accessToken = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: person.subject, tv: 7,
        domain: settings.sourceDomain, client_id: createHash('sha256')
          .update(settings.sourceDomain + settings.clientSecret).digest('hex'),
        email: `${person.userId}@fixture.example`, name: `Live ${person.userId}`,
        active: { orgId: org.externalOrgId, teamId: driftTeam ? 'sibling-team' : team.externalTeamId },
      })}.fixtureSignature`
      person.refreshToken = `fixture-successor-${randomUUID()}`
      return Response.json({ token_type: 'Bearer', access_token: accessToken, refresh_token: person.refreshToken,
        expires_in: 300, refresh_token_expires_in: 3600 })
    }
    assert.equal(path, '/settings/me/global')
    const bearer = headers.get('x-uoa-access-token')!
    const claims = JSON.parse(Buffer.from(bearer.split('.')[1]!, 'base64url').toString()) as { sub: string }
    settingsSubject = claims.sub
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { settings: Record<string, unknown> }
      globalSettings = { ...globalSettings, ...body.settings }
    }
    await afterSettings?.()
    return Response.json({ ok: true, namespace: 'global', settings: globalSettings })
  } }
  const admit = createSessionTeamAdmission(secret, { ...deps, settings, uoaConfigured: true })
  const relay = createPersonalSettingsRelay({ keyRing, settings, deps })
  const run = async <T>(body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(author.issued.token)).authority, body)
  try {
    await t.test('own profile/settings are fresh issuer projections and encrypted successor commits before use', async () => {
      const result = await run(() => relay.readCurrentPersonalSettings())
      assert.equal(result.profile.displayName, `Live ${author.user.id}`)
      assert.deepEqual(result.preferences, { pushEnabled: false, pushShowMessagePreviews: false, language: 'cs' })
      assert.equal(refreshSubject, author.subject)
      assert.equal(settingsSubject, author.subject)
      const credential = await fixture.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: author.familyId } })
      assert.equal(credential.generation, 1)
      const stored = await fixture.user.findUniqueOrThrow({ where: { id: author.user.id } })
      assert.equal(stored.email, null)
      assert.equal(stored.displayName, null)
      assert.equal(stored.preferences, null)
      assert.deepEqual(await run(() => relay.updateCurrentPersonalPreferences({ language: 'en-GB', pushEnabled: true })),
        { language: 'en-GB', pushEnabled: true, pushShowMessagePreviews: false })
      await assert.rejects(run(() => relay.updateCurrentPersonalPreferences({ starred: [{ type: 'channel', id: randomUUID() }] })))
    })
    await t.test('recipient settings cannot borrow the author bearer and missing registration is unavailable', async () => {
      settingsSubject = undefined
      assert.equal(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)), null)
      assert.equal(settingsSubject, undefined)
      const endpoint = await fixture.webPushSubscription.create({ data: { organizationId: org.id,
        userId: recipient.user.id, endpoint: `https://push-fixture.example/${randomUUID()}`,
        p256dh: 'fixture-public-key', auth: 'fixture-subscription-auth' } })
      await offline.query(`INSERT INTO security.push_registration_bindings(endpoint_kind,endpoint_id,installation_ref,
        organization_id,team_id,user_id,session_id,scope_generation,family_id,selection_generation,handoff_generation)
        VALUES('web',$1,'fixture-browser',$2,$3,$4,$5,0,$6,$7,1)`,
      [endpoint.id, org.id, team.id, recipient.user.id, recipient.sid, recipient.familyId, 'b'.repeat(64)])
      assert.deepEqual(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)),
        { language: 'en-GB', pushEnabled: true, pushShowMessagePreviews: false })
      assert.equal(refreshSubject, recipient.subject)
      assert.equal(settingsSubject, recipient.subject)
    })
    await t.test('recipient session revocation after the settings await suppresses the result', async () => {
      afterSettings = async () => {
        await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [recipient.sid])
      }
      assert.equal(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)), null)
      afterSettings = undefined
      await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [recipient.sid])
    })
    await t.test('recipient brands retain its own original SID and fresh admin role instead of author owner', async () => {
      recipientRole = 'admin'
      const result = await run(() => relay.readCurrentTeamNotificationRecipient(recipient.user.id))
      assert.ok(result)
      assert.equal(withAdmittedTeamScope(result.scope, requireAdmittedTeamScope), result.scope)
      assert.deepEqual(await getAuthControl().getSuperAdmin(result.authority, {}), { superAdmin: false })
      assert.equal(result.authority.kind, 'interactive_session')
      assert.equal(result.authority.uoaOrganizationRole, 'admin')
      assert.equal(result.authority.principalId, recipient.user.id)
      assert.equal(result.authority.authorityRef, recipient.sid)
      assert.equal(result.authority.authorityFence, '0')
      assert.equal(result.authority.organizationId, result.scope.organizationId)
      assert.equal(result.authority.teamId, result.scope.teamId)
      assert.equal(result.scope.principalId, recipient.user.id)
      assert.deepEqual(Object.keys(result).sort(), ['authority', 'preferences', 'scope'])
      await assert.rejects(getAuthControl().getSuperAdmin({ ...result.authority }, {}))
      assert.throws(() => withAdmittedTeamScope({ ...result.scope }, requireAdmittedTeamScope))
      recipientRole = 'member'
      const renewed = await withoutTeamAuthority(() => refreshAdmittedTeamScope(result.scope))
      assert.equal(renewed.authorityRef, recipient.sid)
      assert.equal(renewed.teamId, team.id)
      const member = await run(() => relay.readCurrentTeamNotificationRecipient(recipient.user.id))
      assert.ok(member)
      assert.equal(member.authority.uoaOrganizationRole, 'member')
      recipientRole = 'admin'
    })
    await t.test('revocation during independent recipient role verification returns neither brand', async () => {
      afterSettings = async () => { admitRecipientAfterSettings = true }
      let reads = 0
      afterRecipientAdmissionRead = async () => {
        if (++reads === 2) await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1',
          [recipient.sid])
      }
      try {
        assert.equal(await run(() => relay.readCurrentTeamNotificationRecipient(recipient.user.id)), null)
        assert.equal(reads, 2)
      } finally {
        afterSettings = undefined
        afterRecipientAdmissionRead = undefined
        admitRecipientAfterSettings = false
        await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [recipient.sid])
      }
    })
    await t.test('live recipient membership removal during settings access suppresses the result', async () => {
      afterSettings = async () => { excludedSubject = recipient.subject }
      assert.equal(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)), null)
      afterSettings = undefined
      excludedSubject = undefined
    })
    await t.test('revocation committed with successor CAS prevents the settings request', async () => {
      const suffix = randomUUID().replaceAll('-', '')
      const trigger = `fixture_family_revoke_${suffix}`
      // Offline fixture fault injection only: revoke the original recipient SID
      // atomically with successor storage, before the relay can submit settings.
      await offline.query(`CREATE FUNCTION public.${trigger}() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
        BEGIN
          IF NEW.user_id='${recipient.user.id}'::uuid AND NEW.consumed_at IS NOT NULL AND OLD.consumed_at IS NULL THEN
            UPDATE public.auth_sessions SET revoked_at=now() WHERE id='${recipient.sid}'::uuid;
          END IF;
          RETURN NEW;
        END $fixture$`)
      await offline.query(`CREATE TRIGGER ${trigger} AFTER UPDATE ON security.uoa_family_use_receipts
        FOR EACH ROW EXECUTE FUNCTION public.${trigger}()`)
      settingsSubject = undefined
      const previous = await fixture.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: recipient.familyId } })
      try {
        assert.equal(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)), null)
        assert.equal(settingsSubject, undefined)
        const successor = await fixture.uoaSessionCredential.findUniqueOrThrow({
          where: { familyId: recipient.familyId },
        })
        assert.equal(successor.generation, previous.generation + 1)
        assert.ok((await fixture.authSession.findUniqueOrThrow({ where: { id: recipient.sid } })).revokedAt)
      } finally {
        await offline.query(`DROP TRIGGER ${trigger} ON security.uoa_family_use_receipts`)
        await offline.query(`DROP FUNCTION public.${trigger}()`)
        await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [recipient.sid])
      }
    })
    await t.test('a successor for a sibling team is refused before any settings access', async () => {
      driftTeam = true
      settingsSubject = undefined
      assert.equal(await run(() => relay.readCurrentTeamNotificationPreferences(recipient.user.id)), null)
      assert.equal(settingsSubject, undefined)
    })
  } finally { await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()]) }
})
