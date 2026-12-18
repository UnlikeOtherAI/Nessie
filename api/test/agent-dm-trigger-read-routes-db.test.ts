import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { globalAgentHomeKey, type AuthorizedActionContext } from '@nessie/schemas'
import { ensureSharedAgentDm, isAgentTriggerAccessibleToActor, resolveAgentTriggerHolder } from '@nessie/team-admin'

import { registerTeamSectionHook } from '../src/lib/team-section-hook.js'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'
import { admitAgentTriggerRead, AgentTriggerWriteError } from '../src/services/agent-trigger-writes.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * What a person who is not an owner or admin reads of an agent's triggers
 * (docs/standards/trigger-visibility.md → "A DM's person"): in their own
 * session, in their own live DM with the agent in their selected team, the
 * triggers they set up that post into that DM, through one function
 * (`ownDirectRoomTriggerHolder`) for the list, the Done list, activity and a
 * trigger's own page. A trigger of theirs in a project room they are in,
 * another person's DM, a ticket trigger whose board they no longer edit, and
 * someone else's trigger in their DM stay out; a global agent's home counts as
 * a DM, and the person's home with it in another team is read only from that
 * team; a team's own agent is not read from another team at all; a bearer
 * token and MCP keep the manager-only rule.
 */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a DM\'s person reads what they set up there, in the list and on the page alike', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const [person, teammate, admin] = await Promise.all(['person', 'teammate', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `dm-triggers-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `dm-triggers-${suffix}` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [person!.id, teammate!.id, admin!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: person!.id, role: 'member' },
    { organizationId: organization.id, userId: teammate!.id, role: 'member' },
    { organizationId: organization.id, userId: admin!.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { name: `DM ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  // An ordinary agent belongs to one team; only a global agent has a home in every team.
  const agent = await prisma.agent.create({ data: {
    name: 'Scout', organizationId: organization.id, teamId: team.id, projectId: project.id, role: 'assistant',
    visibility: 'team',
  } })
  const dm = (userId: string, teamId: string, projectId: string) => ensureSharedAgentDm(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: organization.id, projectId, teamId, userId })
  const ownDm = await dm(person!.id, team.id, project.id)
  const teammatesDm = await dm(teammate!.id, team.id, project.id)
  // A project room the person is in, with the agent in it.
  const room = await prisma.channel.create({ data: { label: 'room', slug: `room-${suffix.slice(0, 8)}`,
    organizationId: organization.id, projectId: project.id, teamId: team.id, visibility: 'private',
    members: { create: [{ userId: person!.id }] } } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
  const threadIn = (channelId: string, agentId = agent.id) => prisma.thread.create({ data: { channelId, agentId } })

  const board = await prisma.board.create({ data: { name: 'Delivery', organizationId: organization.id, position: 0,
    projectId: project.id, isDefault: true } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: person!.id } })

  const weekly = { cron: '0 9 * * 1' }
  const live = new Date('2099-01-01T09:00:00.000Z')
  const create = async (name: string, channelId: string, data: Record<string, unknown>, agentId = agent.id) => {
    const thread = await threadIn(channelId, agentId)
    return prisma.agentTrigger.create({ data: { agentId, name, type: 'scheduled', targetChannelId: channelId,
      targetThreadId: thread.id, nextRunAt: live, ...data } as never })
  }
  const privateMine = await create('My private weekly', ownDm, { config: { ...weekly, createdByUserId: person!.id } })
  const teamMine = await create('My team weekly', ownDm,
    { config: { ...weekly, authorizerOrigin: { userId: person!.id } } })
  const doneMine = await create('My one-off', ownDm, { config: { mode: 'once', createdByUserId: person!.id },
    nextRunAt: null })
  await prisma.run.create({ data: { agentId: agent.id, finishedAt: new Date(), status: 'completed',
    threadId: doneMine.targetThreadId!, triggerId: doneMine.id } })
  const ticketMine = await create('My ticket rule', ownDm, { type: 'ticket_changed', nextRunAt: null,
    scopeBoardId: board.id, scopeProjectId: project.id,
    config: { boardId: board.id, onAssignment: true, authorUserId: person!.id } })
  const teammatesInMyDm = await create('Teammate\'s weekly in my DM', ownDm,
    { config: { ...weekly, authorizerOrigin: { userId: teammate!.id } } })
  const mineInRoom = await create('My weekly in a project room', room.id,
    { config: { ...weekly, authorizerOrigin: { userId: person!.id } } })
  const mineInTeammatesDm = await create('My weekly in the teammate\'s DM', teammatesDm,
    { config: { ...weekly, authorizerOrigin: { userId: person!.id } } })

  // A global agent's home with the person, in this team and in the other one.
  const designer = await prisma.agent.create({ data: { name: 'Designer', role: 'assistant',
    organizationId: organization.id, systemManaged: true, surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user' } })
  const homeIn = async (teamId: string, projectId: string) => {
    const home = await prisma.channel.create({ data: { label: 'designer',
      slug: `designer-${randomUUID().slice(0, 8)}`, type: 'dm', organizationId: organization.id, projectId, teamId,
      visibility: 'private', systemChannelType: 'system_agent', dmKey: globalAgentHomeKey({ organizationId: organization.id,
        slug: 'designer', teamId, userId: person!.id }) } })
    await prisma.channelMember.create({ data: { channelId: home.id, userId: person!.id } })
    await prisma.agentBinding.create({ data: { agentId: designer.id, channelId: home.id } })
    return home
  }
  const home = await homeIn(team.id, project.id)
  const otherTeamHome = await homeIn(otherTeam.id, otherProject.id)
  const globalMine = await create('My design review', home.id,
    { config: { ...weekly, createdByUserId: person!.id } }, designer.id)
  const globalMineInOtherTeam = await create('My design review in the other team', otherTeamHome.id,
    { config: { ...weekly, createdByUserId: person!.id } }, designer.id)

  let signedIn: { userId: string; role: 'member' | 'admin'; teamId: string } =
    { userId: person!.id, role: 'member', teamId: team.id }
  let via: 'session' | 'bearer' = 'session'
  const actor = () => ({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: signedIn.userId, actorType: 'user', roles: [signedIn.role] },
    tenant: { organizationId: organization.id, teamId: signedIn.teamId },
  }) as unknown as AuthorizedActionContext
  const deps = {
    prisma,
    requireActorContext: () => actor(),
    requireUserActor: () => true,
    resolveAgentTriggerHolder: (context: AuthorizedActionContext, id: string) =>
      resolveAgentTriggerHolder(prisma, context, id),
    isTriggerAccessibleToActor: (context: AuthorizedActionContext, record: { agentId: string | null; id: string }) =>
      record.agentId
        ? isAgentTriggerAccessibleToActor(prisma, context, { agentId: record.agentId, id: record.id })
        : Promise.resolve(false),
  } as unknown as RouteDeps
  let guest = false
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    if (via === 'session') request.authenticatedWith = 'session'
    request.actorContext = actor()
  })
  registerTeamSectionHook(app, {
    teamSectionRule: prisma.teamSectionRule,
    guestSetup: { count: async () => guest ? 1 : 0 },
  } as unknown as PrismaClient)
  registerTriggerReadRoutes(app, deps)
  await app.ready()
  t.after(() => app.close())

  const ids = async (agentId: string, part: '' | '?state=live' | '/done') => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/workflows/agents/${agentId}/triggers${part}` })
    assert.equal(response.statusCode, 200, `${part}: ${response.body}`)
    const rows = response.json().data as Array<{ id?: string; trigger?: { id: string } }>
    return rows.map((row) => row.trigger?.id ?? row.id!).sort()
  }
  const page = async (id: string) =>
    (await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${id}` })).statusCode
  const every = [privateMine, teamMine, doneMine, ticketMine, teammatesInMyDm, mineInRoom, mineInTeammatesDm]
  // The tab and the page admit the same rows: what the list (live and Done) holds, and nothing else.
  const agree = async (expected: string[], label: string) => {
    const listed = [...new Set([...await ids(agent.id, ''), ...await ids(agent.id, '/done')])].sort()
    assert.deepEqual(listed, [...expected].sort(), `${label}: the list`)
    for (const trigger of every) {
      assert.equal(await page(trigger.id), listed.includes(trigger.id) ? 200 : 404, `${label}: ${trigger.name}`)
    }
  }

  // ── The person, in their own session ─────────────────────────────────
  await agree([privateMine.id, teamMine.id, doneMine.id, ticketMine.id], 'the DM\'s person')
  guest = true
  await agree([privateMine.id, teamMine.id, doneMine.id, ticketMine.id], 'a guest in the same DM')
  assert.equal((await app.inject('/api/v1/workflows/triggers/' + privateMine.id + '/history')).statusCode, 200)
  via = 'bearer'
  assert.equal(await page(privateMine.id), 403, 'no delegated fallback when Admin is closed')
  via = 'session'
  assert.deepEqual(await ids(agent.id, '/done'), [doneMine.id])
  const activity = await app.inject({ method: 'GET',
    url: `/api/v1/workflows/agents/${agent.id}/triggers/activity?state=live` })
  assert.equal(activity.statusCode, 200, activity.body)
  for (const row of activity.json().data as Array<{ triggerId: string }>) {
    assert.ok([privateMine.id, teamMine.id, ticketMine.id].includes(row.triggerId), 'activity stays in the same set')
  }

  guest = false
  // ── A global agent's home is their DM with it, in this team only ─────
  assert.deepEqual(await ids(designer.id, ''), [globalMine.id])
  assert.equal(await page(globalMine.id), 200)
  assert.equal(await page(globalMineInOtherTeam.id), 404, 'the home in the other team is not read from this one')

  // ── A ticket rule whose board they no longer edit ─────────────────────
  await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: person!.id } })
  await agree([privateMine.id, teamMine.id, doneMine.id], 'a former board editor')

  // ── The same person in the other team reads that team's home only ─────
  signedIn = { userId: person!.id, role: 'member', teamId: otherTeam.id }
  assert.deepEqual(await ids(designer.id, ''), [globalMineInOtherTeam.id])
  assert.equal(await page(globalMineInOtherTeam.id), 200)
  assert.equal(await page(globalMine.id), 404, 'this team\'s home is not read from the other team')
  // This team's own agent is nobody's DM in the other team: its list and every page of it are refused.
  const fromOtherTeam = await app.inject({ method: 'GET', url: `/api/v1/workflows/agents/${agent.id}/triggers` })
  assert.notEqual(fromOtherTeam.statusCode, 200, fromOtherTeam.body)
  for (const trigger of every) assert.equal(await page(trigger.id), 404, `from the other team: ${trigger.name}`)

  // ── A teammate reads their own DM, where they set nothing up ──────────
  signedIn = { userId: teammate!.id, role: 'member', teamId: team.id }
  await agree([], 'a teammate')

  // ── Not their own session: a bearer token, and MCP ────────────────────
  signedIn = { userId: person!.id, role: 'member', teamId: team.id }
  via = 'bearer'
  for (const part of ['', '/done', '/activity?state=live']) {
    const refused = await app.inject({ method: 'GET', url: `/api/v1/workflows/agents/${agent.id}/triggers${part}` })
    assert.equal(refused.statusCode, 403, `bearer ${part}: ${refused.body}`)
  }
  assert.equal(await page(teamMine.id), 404, 'a bearer token gets no DM arm on the page')
  // The MCP tools (`nessie_agent_triggers_list` and its neighbours) call the admission with no session.
  await assert.rejects(admitAgentTriggerRead(deps, actor(), agent.id),
    (error: unknown) => error instanceof AgentTriggerWriteError && error.status === 403)
  via = 'session'

  // ── An admin is never narrowed ───────────────────────────────────────
  signedIn = { userId: admin!.id, role: 'admin', teamId: team.id }
  const all = await ids(agent.id, '?state=live')
  for (const trigger of [teamMine, teammatesInMyDm, mineInRoom, mineInTeammatesDm]) {
    assert.ok(all.includes(trigger.id), `an admin reads ${trigger.name}`)
  }
})
