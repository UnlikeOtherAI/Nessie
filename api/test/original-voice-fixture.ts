import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'

import { disconnectControlPools, disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { withTeamAuthority, type TeamAdmission, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient, type User, type Team, type Project } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createCredentialTeamAdmission, type CredentialAdmissionDependencies,
  type VoiceCredentialProjection } from '../src/services/credential-team-admission.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { mintVoiceDeviceCredential, rotateVoiceDeviceCredential } from '../src/services/voice/voice-device-credential.js'
import { registerVoiceInstallation } from '../src/services/voice/voice-installation.js'
import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type OriginalVoiceActor = { user: User; team: Team; project: Project; sid: string; token: string;
  authority: TeamAdmission }

/** Only provider responses are controlled. All sessions, device writes and admissions are native. */
export const createOriginalVoiceFixture = async (local = false) => {
  const migrationUrl = requireIsolatedAuthFixture().migrationUrl
  for (const [variable, role] of [['DATABASE_URL', 'runtime'], ['AUTH_CONTROL_DATABASE_URL', 'auth'],
    ['POLICY_CONTROL_DATABASE_URL', 'policy'], ['DISPATCH_CONTROL_DATABASE_URL', 'dispatch'],
    ['DESCRIPTOR_CONTROL_DATABASE_URL', 'descriptor']] as const) {
    const connection = new Client(process.env[variable])
    await connection.connect()
    try {
      assert.equal((await connection.query('SELECT security.check_closed_catalogue($1) AS safe',
        [`nessie_${role === 'runtime' ? 'runtime' : `${role}_control`}`])).rows[0].safe, true)
    } finally { await connection.end() }
  }
  const offline = new Client(migrationUrl), locker = new Client(migrationUrl)
  const fixtureUrl = new URL(migrationUrl)
  fixtureUrl.searchParams.set('connection_limit', '2')
  const fixture = new PrismaClient({ datasources: { db: { url: fixtureUrl.toString() } }, log: [] })
  const prisma = getPrismaClient({ connectionLimit: 4 })
  let onMembership: (() => Promise<void>) | undefined
  const close = async () => {
    onMembership = undefined
    await locker.query('ROLLBACK').catch(() => undefined)
    const results = await Promise.allSettled([
      fixture.$disconnect(), offline.end(), locker.end(), disconnectPrismaClient(), disconnectControlPools(),
    ])
    const failure = results.find((result) => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
  try {
    await Promise.all([offline.connect(), locker.connect()])
    const org = await fixture.organization.create({ data: local
      ? { name: 'Original local voice' } : { externalOrgId: randomUUID() } })
    const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: local
      ? { organizationId: org.id, name: 'Original local Team' }
      : { organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID() } })))
    const settings: UoaDelegatedIdentitySettings | null = local ? null : {
      authBaseUrl: 'https://voice-uoa.example', configUrl: 'https://voice-nessie.example/uoa.json',
      sourceDomain: 'voice-nessie.example', kid: 'fixture-kid', clientSecret: 'fixture-client',
      privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
        .export({ type: 'pkcs8', format: 'pem' }).toString(),
    }
    const dependencies: CredentialAdmissionDependencies = { settings, uoaConfigured: !local,
      resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => {
        await onMembership?.()
        return Response.json({ org: { org_id: org.externalOrgId, org_role: 'admin',
          teams: teams.map((team) => team.externalTeamId) } })
      } }
    const authSecret = 'original-voice-fixture-only'
    const admitSession = createSessionTeamAdmission(authSecret, dependencies)
    const actors: OriginalVoiceActor[] = []
    for (let index = 0; index < 4; index++) {
      const team = teams[index === 2 ? 1 : 0]!
      const user: User = index === 3 ? actors[0]!.user : await fixture.user.create({ data: local
        ? { email: `voice-${randomUUID()}@example.test`, displayName: 'Local voice owner' }
        : { uoaSub: randomUUID() } })
      if (local && index !== 3) {
        await fixture.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
        await fixture.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
      }
      const sid = randomUUID(), projectId = randomUUID()
      await fixture.authSession.create({ data: { id: sid, userId: user.id,
        selectedOrganizationId: org.id, selectedTeamId: team.id } })
      const token = issueSessionToken({ org: org.id, team: team.id, proj: projectId, sub: user.id,
        sg: '0', tv: 0, roles: ['owner'], providerId: local ? 'local' : 'fixture-uoa',
        providerType: local ? 'local-bootstrap' : 'uoa', ...(!local ? { uoaIdentity: {
          subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
        } } : {}),
      }, authSecret, 900, sid).token
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
        provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,$8,$9,$10,
        clock_timestamp()+interval '1 hour')`, [sid, user.id, org.id, team.id, org.externalOrgId,
        team.externalTeamId, user.uoaSub, local ? null : 7, local ? 'local' : 'fixture-uoa', digest(token)])
      const authority = (await admitSession(token)).authority
      const project = await withTeamAuthority(authority, async () => await prisma.project.create({ data: {
        id: projectId, organizationId: org.id, teamId: team.id, name: 'Original voice project',
      } }))
      actors.push({ user, team, sid, token, authority, project })
    }
    const owner = actors[0]!, peer = actors[1]!, sibling = actors[2]!, replacement = actors[3]!
    const run = async <T>(body: () => Promise<T>, actor = owner) =>
      withTeamAuthority((await admitSession(actor.token)).authority, async () => await body())
    const register = async (actor = owner) => run(() => registerVoiceInstallation(prisma, {
      organizationId: org.id, userId: actor.user.id, platform: 'ios', env: {},
    }), actor)
    const mint = async (installationId: string, actor = owner) => run(() => mintVoiceDeviceCredential(prisma, {
      organizationId: org.id, teamId: actor.team.id, projectId: actor.project.id,
      userId: actor.user.id, sessionId: actor.sid, tokenVersion: 0, installationId,
    }), actor)
    const admitVoice = createCredentialTeamAdmission('voice_credential', dependencies)
    const rotate = async (token: string, credential: VoiceCredentialProjection, authority?: TeamAdmission) =>
      withTeamAuthority(authority ?? (await admitVoice(token)).authority,
        async () => await rotateVoiceDeviceCredential(prisma, credential, dependencies))
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const observeWait = async (fragment: string, minimum = 1) => {
      for (let attempt = 0; attempt < 150; attempt++) {
        if (Number((await offline.query(`SELECT count(*) AS blocked FROM pg_stat_activity
          WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1`,
        [`%${fragment}%`])).rows[0].blocked) >= minimum) return
        await pause(10)
      }
      assert.fail('The actual original native operation must wait on the held source row.')
    }
    const observeExpiry = async (expiry: Date) => {
      for (let attempt = 0; attempt < 250; attempt++) {
        if ((await offline.query('SELECT clock_timestamp()>$1::timestamptz AS expired', [expiry])).rows[0].expired) return
        await pause(20)
      }
      assert.fail('The original source expiry must be observed on the database clock.')
    }
    return { org, teams, owner, peer, sibling, replacement, fixture, prisma, offline, locker,
      dependencies, authSecret, settings,
      run, register, mint, rotate, admitSession, admitVoice, observeWait, observeExpiry,
      setMembershipHook: (hook?: () => Promise<void>) => { onMembership = hook },
      close,
    }
  } catch (error) {
    await close().catch(() => undefined)
    throw error
  }
}
