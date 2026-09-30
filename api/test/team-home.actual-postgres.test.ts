import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { disconnectControlPools, disconnectPrismaClient, getPrismaClient, TeamScopeError } from '@nessie/db'
import { withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { issueSessionToken } from '../src/auth/session.js'
import { ensureSharedChannelRootInTransaction } from '../../packages/team-admin/src/channel-create.js'
import { ensureSystemTeam } from '../../packages/team-admin/src/system-teams.js'
import { channelTeamInclude } from '../../packages/team-admin/src/channel-records.js'
import { resolveTeamProject } from '../../packages/team-admin/src/team-project.js'
import { ensureGlobalAgentBootstrap } from '../../packages/team-admin/src/global-agent-bootstrap.js'
import { AGENT_DESIGNER_BLUEPRINT } from '../../packages/team-admin/src/global-agent-blueprints.js'
import { createAgentMailbox, loadAgentMailbox, resolveMailboxByAddress,
  updateAgentMailbox, retireAgentMailbox } from '../../packages/team-admin/src/agent-mailbox.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; real Team home coverage cannot skip.`)
  return value
}

test('real Team homes and person-owned assistants use restricted PostgreSQL', async (t) => {
  const url = required('MIGRATION_DATABASE_URL')
  assert.ok(['nessie_team_isolation_db_0930_6d1580b1', 'nessie_team_isolation_db_api_0930_5e4dfd6d',
    'nessie_team_isolation_db_api_0930_5d2d4476']
    .includes(new URL(url).pathname.slice(1)), 'Use an explicitly reserved isolated fixture.')
  assert.equal(new URL(required('DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const prisma = getPrismaClient({ connectionLimit: 4 })
  const org = await fixture.organization.create({ data: { externalOrgId: `homes-${randomUUID()}` } })
  const users = await Promise.all(['one', 'two'].map(() => fixture.user.create({ data: { uoaSub: randomUUID() } })))
  const teams = await Promise.all(['A', 'B'].map(() => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
  } })))
  const secret = 'fixture-original-home-session-secret'
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa-home-fixture.example', sourceDomain: 'nessie-home-fixture.example',
    configUrl: 'https://nessie-home-fixture.example/uoa.json', clientSecret: 'fixture-domain-secret', kid: 'fixture-kid',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  let role = 'admin'
  const admit = createSessionTeamAdmission(secret, { settings, uoaConfigured: true,
    resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => Response.json({ org: {
      org_id: org.externalOrgId, org_role: role, teams: teams.map((team) => team.externalTeamId),
    } }),
  })
  const tokens = new Map<string, string>()
  for (const team of teams) for (const user of users) {
    const sid = randomUUID()
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    const token = issueSessionToken({ org: org.id, proj: randomUUID(), team: team.id, sub: user.id, sg: '0', tv: 0,
      providerId: 'fixture-uoa', providerType: 'uoa', roles: ['owner'], uoaIdentity: {
        subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
      } }, secret, 300, sid).token
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
    [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, user.uoaSub,
      createHash('sha256').update(token).digest('hex')])
    tokens.set(`${team.id}:${user.id}`, token)
  }
  const [a, b] = teams
  const [one, two] = users
  assert.ok(a && b && one && two)
  const run = async <T>(teamId: string, userId: string, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(tokens.get(`${teamId}:${userId}`)!)).authority, async () => await body())
  const roots = new Map<string, string>()
  try {
    await t.test('parallel home resolution creates one root and defaults inside each real Team', async () => {
      for (const team of teams) {
        const resolve = () => run(team.id, one.id, () => prisma.$transaction((tx) =>
          ensureSharedChannelRootInTransaction(tx, org.id)))
        const [first, second] = await Promise.all([resolve(), resolve()])
        assert.deepEqual(first, second)
        assert.equal(first.teamId, team.id)
        roots.set(team.id, first.projectId)
        const project = await fixture.project.findUniqueOrThrow({ where: { id: first.projectId } })
        assert.equal(project.teamId, team.id)
        assert.equal(project.channelRoot, true)
        const channels = await run(team.id, one.id, () => prisma.channel.findMany({
          select: { slug: true, teamId: true },
        }))
        assert.deepEqual(channels.map((row) => row.slug).sort(), ['general', 'random'])
        assert.ok(channels.every((row) => row.teamId === team.id))
        const record = await run(team.id, one.id, () => prisma.channel.findFirstOrThrow({
          where: { slug: 'general' }, include: channelTeamInclude,
        }))
        assert.equal(record.project.id, first.projectId)
        assert.equal('team' in record, false)
      }
      assert.notEqual(roots.get(a.id), roots.get(b.id))
      assert.equal(await fixture.team.count({ where: { organizationId: org.id } }), 2)
      await assert.rejects(ensureSystemTeam(prisma, { organizationId: org.id, name: 'foreign', lockKey: 'foreign' }),
        TeamScopeError)
      await assert.rejects(run(a.id, one.id, () => prisma.$transaction((tx) =>
        ensureSharedChannelRootInTransaction(tx, randomUUID()))), TeamScopeError)
    })
    await t.test('an archived default stays archived and system names cannot select a sibling Team', async () => {
      await run(a.id, one.id, () => prisma.channel.updateMany({ where: { slug: 'random' },
        data: { archivedAt: new Date() } }))
      const id = await run(a.id, one.id, () => ensureSystemTeam(prisma, {
        organizationId: org.id, name: 'Global Agent System', lockKey: 'global_agent_system_team',
      }))
      assert.equal(id, a.id)
      assert.equal(await fixture.channel.count({ where: { teamId: a.id, type: 'standard' } }), 2)
      assert.equal(await run(a.id, one.id, () => resolveTeamProject(prisma, {
        organizationId: org.id, teamId: b.id, projectId: roots.get(b.id)!,
      })), null)
    })
    await t.test('one person has independent PA agents and DMs in each Team, and another person has their own', async () => {
      const home = (teamId: string, userId: string) => run(teamId, userId, () =>
        ensurePersonalAssistantBootstrap(prisma, { organizationId: org.id, userId }))
      const [first, same] = await Promise.all([home(a.id, one.id), home(a.id, one.id)])
      assert.deepEqual(first, same)
      const secondTeam = await home(b.id, one.id)
      const secondPerson = await home(a.id, two.id)
      for (const result of [secondTeam, secondPerson]) {
        assert.notEqual(first.agentId, result.agentId)
        assert.notEqual(first.channelId, result.channelId)
      }
      for (const [teamId, userId, result] of [[a.id, one.id, first], [b.id, one.id, secondTeam],
        [a.id, two.id, secondPerson]] as const) {
        const agent = await fixture.agent.findUniqueOrThrow({ where: { id: result.agentId } })
        assert.equal(agent.teamId, teamId)
        assert.equal(agent.ownerUserId, userId)
        assert.equal(agent.visibility, 'private')
        const channel = await fixture.channel.findUniqueOrThrow({ where: { id: result.channelId } })
        assert.equal(channel.teamId, teamId)
        assert.equal(channel.projectId, roots.get(teamId))
        assert.equal(channel.dmKey, `pa:${org.id}:${userId}`)
      }
      await run(a.id, two.id, async () => {
        assert.equal(await prisma.agent.findUnique({ where: { id: first.agentId } }), null)
        await assert.rejects(ensurePersonalAssistantBootstrap(prisma, { organizationId: org.id, userId: one.id }))
      })
      await run(b.id, one.id, async () => {
        assert.equal(await prisma.agent.findUnique({ where: { id: first.agentId } }), null)
        assert.equal(await prisma.channel.findUnique({ where: { id: first.channelId } }), null)
      })
    })
    await t.test('global blueprint agents repeat per Team while home DMs repeat per original person', async () => {
      const home = (teamId: string, userId: string) => run(teamId, userId, () => ensureGlobalAgentBootstrap(prisma, {
        organizationId: org.id, userId, blueprint: AGENT_DESIGNER_BLUEPRINT,
      }))
      const first = await home(a.id, one.id)
      const sameTeam = await home(a.id, two.id)
      const sibling = await home(b.id, one.id)
      assert.equal(first.agentId, sameTeam.agentId)
      assert.notEqual(first.channelId, sameTeam.channelId)
      assert.notEqual(first.agentId, sibling.agentId)
      assert.notEqual(first.channelId, sibling.channelId)
      const channel = await fixture.channel.findUniqueOrThrow({ where: { id: sibling.channelId } })
      assert.equal(channel.projectId, roots.get(b.id))
      assert.equal(await fixture.team.count({ where: { organizationId: org.id } }), 2)
    })
    await t.test('mailbox rooms stay in their agent Team and foreign addresses produce no list or suggestions', async () => {
      const agents = await Promise.all(teams.map((team) => run(team.id, one.id, () => prisma.agent.create({ data: {
        organizationId: org.id, teamId: team.id, name: `Mailbox ${team.id}`, agentKind: 'shared',
        visibility: 'team', role: 'assistant', executionMode: 'inference',
      } }))))
      const addressName = `team-home-${randomUUID()}`
      const create = (i: number) => run(teams[i]!.id, one.id, () => createAgentMailbox(prisma, {
        organizationId: org.id, agentId: agents[i]!.id, localPart: addressName, defaultDomain: 'fixture.invalid',
        createdByUserId: one.id,
      }))
      const mailbox = await create(0)
      const room = await fixture.channel.findUniqueOrThrow({ where: { id: mailbox.channelId } })
      assert.equal(room.teamId, a.id)
      assert.equal(room.projectId, roots.get(a.id))
      await assert.rejects(create(1), { refusal: 'address_taken',
        message: 'That address is unavailable.', suggestions: [] })
      await run(b.id, one.id, async () => {
        assert.equal(await loadAgentMailbox(prisma, { organizationId: org.id, agentId: agents[0]!.id }), null)
        assert.equal(await resolveMailboxByAddress(prisma, mailbox.address), null)
        assert.equal(await updateAgentMailbox(prisma, { organizationId: org.id, mailboxId: mailbox.id,
          displayName: 'Foreign' }), null)
        assert.equal(await retireAgentMailbox(prisma, { organizationId: org.id, mailboxId: mailbox.id }), false)
      })
      role = 'member'
      await assert.rejects(run(a.id, one.id, () => updateAgentMailbox(prisma, {
        organizationId: org.id, mailboxId: mailbox.id, displayName: 'Refused',
      })), { refusal: 'not_owner' })
      role = 'admin'
      assert.equal((await run(a.id, one.id, () => updateAgentMailbox(prisma, {
        organizationId: org.id, mailboxId: mailbox.id, displayName: 'Own Team',
      })))?.displayName, 'Own Team')
    })
    await t.test('UOA human labels and membership remain absent from product persistence', async () => {
      assert.equal(await fixture.organizationMember.count({ where: { organizationId: org.id } }), 0)
      assert.equal(await fixture.teamMember.count({ where: { teamId: { in: teams.map((team) => team.id) } } }), 0)
      assert.equal((await fixture.organization.findUniqueOrThrow({ where: { id: org.id } })).name, null)
      for (const user of users) {
        assert.equal((await fixture.user.findUniqueOrThrow({ where: { id: user.id } })).email, null)
      }
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools(), disconnectPrismaClient()])
  }
})
