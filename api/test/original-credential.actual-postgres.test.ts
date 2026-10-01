import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { createAuthControlAdmitter, disconnectControlPools, disconnectPrismaClient, getAuthControl,
  getPrismaClient } from '@nessie/db'
import { withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createCredentialTeamAdmission } from '../src/services/credential-team-admission.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { mintVoiceDeviceCredential } from '../src/services/voice/voice-device-credential.js'
import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')

test('Agent and native Voice credentials retain their original issuing session on PostgreSQL', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  const offline = new Client(url), locker = new Client(url)
  await Promise.all([offline.connect(), locker.connect()])
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const prisma = getPrismaClient({ connectionLimit: 4 })
  try {
    const org = await fixture.organization.create({ data: { externalOrgId: randomUUID() } })
    const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: {
      organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
    } })))
    const person = await fixture.user.create({ data: { uoaSub: randomUUID() } })
    const sessions = [randomUUID(), randomUUID(), randomUUID()]
    const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://credential-uoa.example',
      configUrl: 'https://credential-nessie.example/uoa.json', sourceDomain: 'credential-nessie.example',
      kid: 'fixture-kid', clientSecret: 'fixture-client', privateKeyPem: generateKeyPairSync('rsa', {
        modulusLength: 2048,
      }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
    let role = 'admin', onMembership: (() => Promise<void>) | undefined
    const deps = { settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () => {
        await onMembership?.()
        return Response.json({ org: { org_id: org.externalOrgId, org_role: role,
          teams: teams.map((row) => row.externalTeamId) } })
      } }
    const sessionAdmission = createSessionTeamAdmission('fixture-credential-session-secret', deps)
    const tokens: string[] = []
    for (const [index, sid] of sessions.entries()) {
      const team = teams[index === 2 ? 1 : 0]!
      await fixture.authSession.create({ data: { id: sid, userId: person.id,
        selectedOrganizationId: org.id, selectedTeamId: team.id } })
      const token = issueSessionToken({ org: org.id, team: team.id, proj: randomUUID(), sub: person.id,
        sg: '0', tv: 0, roles: ['owner'], providerId: 'fixture-uoa', providerType: 'uoa', uoaIdentity: {
          subject: person.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
        } }, 'fixture-credential-session-secret', 900, sid).token
      tokens.push(token)
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
        provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,
        clock_timestamp()+interval '1 hour')`,
      [sid, person.id, org.id, team.id, org.externalOrgId, team.externalTeamId, person.uoaSub, hash(token)])
    }
    const run = async <T>(body: () => Promise<T>, index = 0) =>
      withTeamAuthority((await sessionAdmission(tokens[index]!)).authority, async () => await body())
    const project = await run(() => prisma.project.create({ data: { organizationId: org.id,
      teamId: teams[0]!.id, name: 'Original credential project' } }))
    const sibling = await run(() => prisma.project.create({ data: { organizationId: org.id,
      teamId: teams[1]!.id, name: 'Sibling credential project' } }), 2)
    const installation = await fixture.voiceInstallation.create({ data: {
      organizationId: org.id, userId: person.id, platform: 'ios',
    } })
    const mintAgent = (ttlMs?: number) => run(() => mintAgentAccessCredential(prisma, {
      organizationId: org.id, projectId: project.id, teamId: teams[0]!.id, userId: person.id,
      label: 'Original agent', scopes: ['documents_read'], ttlMs,
    }))
    const mintVoice = () => run(() => mintVoiceDeviceCredential(prisma, { organizationId: org.id,
      projectId: project.id, teamId: teams[0]!.id, userId: person.id, sessionId: sessions[0]!,
      installationId: installation.id, tokenVersion: 0 }))
    const agent = await mintAgent(), voice = await mintVoice()
    const admitAgent = createCredentialTeamAdmission('agent_credential', deps)
    const admitVoice = createCredentialTeamAdmission('voice_credential', deps)
    const credentialCases = [{ minted: agent, admit: admitAgent, kind: 'agent_credential' },
      { minted: voice, admit: admitVoice, kind: 'voice_credential' }] as const
    await t.test('restricted minting captures exact original SID, generation, project and native device', async () => {
      const rows = (await offline.query(`SELECT * FROM security.credential_authority_bindings
        WHERE credential_id=ANY($1::uuid[])`, [[agent.credential.id, voice.credential.id]])).rows
      assert.equal(rows.length, 2)
      assert.ok(rows.every((row) => row.original_session_id === sessions[0]
        && row.original_scope_generation === '0' && row.original_project_id === project.id
        && row.organization_id === org.id && row.team_id === teams[0]!.id))
      assert.equal(rows.find((row) => row.credential_kind === 'voice_credential')?.original_voice_installation_id,
        installation.id)
      assert.ok(rows.every((row) => !JSON.stringify(row).includes(agent.token)
        && !JSON.stringify(row).includes(voice.token)))
      assert.equal(await fixture.organizationMember.count({ where: { organizationId: org.id } }), 0)
      assert.equal(await fixture.teamMember.count({ where: { teamId: { in: teams.map((row) => row.id) } } }), 0)
      for (const value of credentialCases) {
        const admitted = await value.admit(value.minted.token)
        assert.equal(admitted.authority.scope.authorityKind, value.kind)
        assert.equal(admitted.authority.scope.teamId, teams[0]!.id)
        assert.equal(admitted.authority.scope.principalId, person.id)
        assert.equal(admitted.authority.organizationRole, 'admin')
        assert.equal(admitted.credential.projectId, project.id)
        assert.ok(!Object.hasOwn(admitted.credential, 'tokenHash'))
        await withTeamAuthority(admitted.authority, async () => {
          const rows = await prisma.project.findMany({ where: { id: { in: [project.id, sibling.id] } },
            select: { id: true } })
          assert.deepEqual(rows, [{ id: project.id }])
        })
      }
      assert.equal((await admitVoice(voice.token)).actorContext.actionContext.sessionId, sessions[0])
    })
    await t.test('both fixed own-credential expiry projections carry UTC without changing the native epoch', async () => {
      for (const value of credentialCases) {
        const admitted = await value.admit(value.minted.token)
        const raw = await getAuthControl().inspectCredential(admitted.authority.control, { purpose: 'own_credential' })
        assert.ok(typeof raw === 'object' && raw !== null && 'expiresAt' in raw
          && typeof raw.expiresAt === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(raw.expiresAt))
        const stored = value.kind === 'agent_credential'
          ? await fixture.agentAccessCredential.findUniqueOrThrow({ where: { id: value.minted.credential.id } })
          : await fixture.voiceDeviceCredential.findUniqueOrThrow({ where: { id: value.minted.credential.id } })
        assert.equal(admitted.credential.expiresAt.getTime(), stored.expiresAt.getTime())
      }
    })
    await t.test('fresh roles replace old JWT roles and sibling tuples cannot mint credentials', async () => {
      role = 'member'
      for (const value of credentialCases) assert.equal(
        (await value.admit(value.minted.token)).authority.organizationRole, 'member')
      role = 'admin'
      await assert.rejects(run(() => mintAgentAccessCredential(prisma, { organizationId: org.id,
        projectId: sibling.id, teamId: teams[0]!.id, userId: person.id,
        label: 'Foreign project', scopes: ['documents_read'] })))
      await assert.rejects(run(() => mintVoiceDeviceCredential(prisma, { organizationId: org.id,
        projectId: project.id, teamId: teams[0]!.id, userId: person.id, sessionId: sessions[1]!,
        installationId: installation.id, tokenVersion: 0 })))
    })
    await t.test('deliberate no-IdP identity admits both credential kinds from its exact local source', async () => {
      const localOrg = await fixture.organization.create({ data: { name: 'Local credential fixture' } })
      const localTeam = await fixture.team.create({ data: { organizationId: localOrg.id, name: 'Local Team' } })
      const localUser = await fixture.user.create({ data: { email: `local-${randomUUID()}@example.test`,
        displayName: 'Local Person' } })
      await fixture.organizationMember.create({ data: { organizationId: localOrg.id,
        userId: localUser.id, role: 'owner' } })
      await fixture.teamMember.create({ data: { teamId: localTeam.id, userId: localUser.id, role: 'admin' } })
      const sid = randomUUID()
      await fixture.authSession.create({ data: { id: sid, userId: localUser.id,
        selectedOrganizationId: localOrg.id, selectedTeamId: localTeam.id } })
      const token = issueSessionToken({ org: localOrg.id, team: localTeam.id, proj: randomUUID(), sub: localUser.id,
        sg: '0', tv: 0, roles: ['owner'], providerId: 'local', providerType: 'local-bootstrap',
      }, 'fixture-credential-session-secret', 900, sid).token
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,clock_timestamp()+interval '1 hour')`,
      [sid, localUser.id, localOrg.id, localTeam.id, hash(token)])
      const localDeps = { settings: null, uoaConfigured: false }
      const localSession = await createSessionTeamAdmission('fixture-credential-session-secret', localDeps)(token)
      const device = await fixture.voiceInstallation.create({ data: {
        organizationId: localOrg.id, userId: localUser.id, platform: 'android',
      } })
      const minted = await withTeamAuthority(localSession.authority, async () => {
        const project = await prisma.project.create({ data: {
          organizationId: localOrg.id, teamId: localTeam.id, name: 'Local original project',
        } })
        return {
          agent: await mintAgentAccessCredential(prisma, { organizationId: localOrg.id, teamId: localTeam.id,
            projectId: project.id, userId: localUser.id, label: 'Local agent', scopes: ['documents_read'] }),
          voice: await mintVoiceDeviceCredential(prisma, { organizationId: localOrg.id, teamId: localTeam.id,
            projectId: project.id, userId: localUser.id, sessionId: sid,
            installationId: device.id, tokenVersion: 0 }),
        }
      })
      for (const [kind, credential] of [['agent_credential', minted.agent], ['voice_credential', minted.voice]] as const) {
        const result = await createCredentialTeamAdmission(kind, localDeps)(credential.token)
        assert.equal(result.authority.scope.teamId, localTeam.id)
        assert.equal(result.authority.scope.authorityKind, kind)
        assert.equal(result.authority.organizationRole, 'owner')
        assert.equal(result.authority.uoaIdentity, null)
        await offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sid])
        try { await assert.rejects(createCredentialTeamAdmission(kind, localDeps)(credential.token)) } finally {
          await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [sid])
        }
      }
    })
    await t.test('another live same-person SID cannot replace a retired original or Team generation', async () => {
      for (const sql of ['revoked_at=clock_timestamp()', 'scope_generation=1',
        `selected_team_id='${teams[1]!.id}'`]) {
        await offline.query(`UPDATE public.auth_sessions SET ${sql} WHERE id=$1`, [sessions[0]])
        for (const value of credentialCases) await assert.rejects(value.admit(value.minted.token))
        assert.ok(await sessionAdmission(tokens[1]!))
        await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL,scope_generation=0,selected_team_id=$2 WHERE id=$1',
          [sessions[0], teams[0]!.id])
      }
    })
    await t.test('retirement during the independently fresh issuer call refuses retained authority', async () => {
      for (const value of credentialCases) {
        onMembership = async () => {
          await offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessions[0]])
        }
        await assert.rejects(value.admit(value.minted.token))
        onMembership = undefined
        await offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [sessions[0]])
      }
    })
    await t.test('expired source and changed credential/device provenance cannot be adopted', async () => {
      const previous = (await offline.query(`SELECT expires_at FROM security.credential_authority_bindings
        WHERE credential_id=$1`, [agent.credential.id])).rows[0]
      await offline.query(`UPDATE security.credential_authority_bindings
        SET expires_at=clock_timestamp()-interval '1 second' WHERE credential_id=$1`, [agent.credential.id])
      try { await assert.rejects(admitAgent(agent.token)) } finally {
        await offline.query('UPDATE security.credential_authority_bindings SET expires_at=$2 WHERE credential_id=$1',
          [agent.credential.id, previous.expires_at])
      }
      await offline.query('UPDATE public.voice_installations SET revoked_at=clock_timestamp() WHERE id=$1',
        [installation.id])
      try { await assert.rejects(admitVoice(voice.token)) } finally {
        await offline.query('UPDATE public.voice_installations SET revoked_at=NULL WHERE id=$1', [installation.id])
      }
      await offline.query('UPDATE security.credential_authority_bindings SET original_project_id=$2 WHERE credential_id=$1',
        [agent.credential.id, sibling.id])
      try { await assert.rejects(admitAgent(agent.token)) } finally {
        await offline.query('UPDATE security.credential_authority_bindings SET original_project_id=$2 WHERE credential_id=$1',
          [agent.credential.id, project.id])
      }
      const short = await mintAgent(1_000)
      onMembership = async () => {
        for (let n = 0; n < 100; n++) {
          const row = (await offline.query('SELECT clock_timestamp()>$1::timestamptz AS expired',
            [short.credential.expiresAt])).rows[0]
          if (row.expired) return
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        assert.fail('The original native credential expiry must be observed on the DB clock.')
      }
      await assert.rejects(admitAgent(short.token))
      onMembership = undefined
    })
    await t.test('a native admission expiring behind a held source table lock returns no projection', async () => {
      const cap = await createAuthControlAdmitter({ verify: async () => ({ kind: 'credential_bearer',
        issuerId: 'nessie.voice.bearer.v1', evidenceDigest: hash(voice.token), expiresAt: Date.now() + 1_500,
      }) }).admit(null)
      await locker.query('BEGIN')
      await locker.query('LOCK TABLE public.voice_device_credentials IN ACCESS EXCLUSIVE MODE')
      const held = getAuthControl().inspectCredential(cap, { purpose: 'admit_presented', tokenHash: hash(voice.token) })
      let observed = false
      for (let n = 0; n < 100; n++) {
        observed = (await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
          WHERE datname=current_database() AND wait_event_type='Lock'
           AND query LIKE '%auth_inspect_credential%') AS blocked`)).rows[0].blocked
        if (observed) break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(observed, true, 'The genuine native RPC must wait on the held original source table.')
      let expired = false
      for (let n = 0; n < 100; n++) {
        expired = (await offline.query('SELECT clock_timestamp()>to_timestamp($1/1000.0) AS expired',
          [cap.expiresAt])).rows[0].expired
        if (expired) break
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      assert.equal(expired, true, 'The original native admission expires on the actual DB clock.')
      await locker.query('ROLLBACK')
      await assert.rejects(held, { message: 'The fixed control operation was refused.' })
    })
    await t.test('every login class denies private bindings, lineage helpers and raw identity', async () => {
      for (const [variable, role] of [['DATABASE_URL', 'nessie_runtime'],
        ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'], ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'],
        ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const) {
        const raw = new Client(process.env[variable]!)
        await raw.connect()
        try {
          for (const sql of ['SELECT * FROM security.credential_authority_bindings',
            "SELECT security.credential_source_metadata('{}')", 'SELECT * FROM public.users',
            "SELECT security.scope_authority_active_before_original_credential_lineage('[]')"]) {
            await assert.rejects(raw.query(sql), { code: '42501' })
          }
          assert.equal((await raw.query('SELECT security.check_closed_catalogue($1) AS closed', [role])).rows[0].closed, true)
        } finally { await raw.end() }
      }
    })
  } finally {
    await locker.query('ROLLBACK')
    await Promise.all([disconnectPrismaClient(), disconnectControlPools(), fixture.$disconnect(),
      offline.end(), locker.end()])
  }
})
