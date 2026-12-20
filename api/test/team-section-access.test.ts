import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { allowedTeamSections, configurableTeamSections, type AuthorizedActionContext } from '@nessie/schemas'
import { canReadUserEvent } from '../src/realtime/user-event-delivery.js'
import { createRealtimeDeliveryEntitlements } from '../src/realtime/delivery-entitlements.js'
import { payrollPermissions } from '../src/services/finance-payroll/access.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { readTeamSectionPolicy } from '@nessie/db'
import { registerTeamSectionAccess } from '../src/routes/team-section-access.js'
import { registerTeamSectionHook } from '../src/lib/team-section-hook.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('team administrator sets live defaults and independent overrides without granting payroll authority', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const org = await prisma.organization.create({ data: { name: 'Section access test' } })
  const users = await Promise.all([0, 1, 2].map(() => prisma.user.create({ data: {
    organizationMembers: { create: { organizationId: org.id, role: 'member' } },
  } })))
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Test project' } })
  const teams = await Promise.all(['A', 'B'].map(name => prisma.team.create({ data: { projectId: project.id, name,
    members: { create: users.slice(0, 2).map((u, i) => ({ userId: u.id, role: i ? 'member' as const : 'admin' as const })) } } })))
  const [manager, member, newcomer] = [users[0]!, users[1]!, users[2]!] as const
  const [a, b] = [teams[0]!, teams[1]!] as const
  let selected = a.id
  let person = manager.id
  const actor = () => ({ tenant: { organizationId: org.id, teamId: selected },
    actionContext: { requestId: randomUUID() }, actor: { actorType: 'user', actorId: person, roles: ['member'] } }) as AuthorizedActionContext
  app.addHook('preHandler', async request => { request.actorContext = actor() })
  registerTeamSectionHook(app, prisma)
  registerTeamSectionAccess(app, { prisma, requireActorContext: actor } as unknown as RouteDeps)
  app.get('/api/v1/finance/test-record', async () => ({ ok: true }))
  app.get('/api/v1/messaging/search', async () => ({ ok: true }))
  app.get('/api/v1/messaging/channels/:channelId/messages/search', async () => ({ ok: true }))
  app.get('/api/v1/messaging/channels', async () => ({ ok: true }))
  app.get('/api/v1/knowledge', async () => ({ ok: true }))
  app.post('/api/v1/tasks/projects', async () => ({ ok: true }))
  const edit = (section: string, allowed: boolean | null, subject?: string, teamId = selected) =>
    app.inject({ method: 'PATCH', url: '/api/v1/identity/team/section-access?' + new URLSearchParams({
      teamId, ...(subject ? { subject } : {}),
    }), payload: { section, allowed } })
  const finance = () => app.inject({ method: 'GET', url: '/api/v1/finance/test-record' })
  try {
    const initial = await readTeamSectionPolicy(prisma, a.id, member.id)
    assert.deepEqual(allowedTeamSections(initial), configurableTeamSections)
    for (const fixed of ['channels', 'knowledge']) assert.equal((await edit(fixed, false)).statusCode, 400)
    assert.equal((await edit('finance', false, undefined, b.id)).statusCode, 409)
    assert.equal((await edit('finance', true, newcomer.id)).statusCode, 404)
    assert.equal((await edit('finance', false)).statusCode, 200)
    person = member.id
    assert.equal((await finance()).statusCode, 403)
    assert.equal((await edit('finance', true)).statusCode, 403)
    selected = b.id
    assert.equal((await finance()).statusCode, 200)
    selected = a.id
    person = manager.id
    assert.equal((await edit('finance', true, member.id)).statusCode, 200)
    await prisma.teamMember.create({ data: { userId: newcomer.id, teamId: a.id, role: 'member' } })
    person = newcomer.id
    assert.equal((await finance()).statusCode, 403)
    person = member.id
    assert.equal((await finance()).statusCode, 200)
    // Somebody who comes back as a guest does not keep the sections they were given as a member.
    await prisma.guestSetup.create({ data: { teamId: a.id, userId: member.id, standingId: randomUUID() } })
    assert.equal((await finance()).statusCode, 403)
    assert.deepEqual(allowedTeamSections(await readTeamSectionPolicy(prisma, a.id, member.id)), ['projects', 'search'])
    await prisma.guestSetup.deleteMany({ where: { teamId: a.id } })
    assert.equal((await finance()).statusCode, 200)
    const admitted = await admitLocalFinanceHuman(prisma, actor())
    const payroll = await payrollPermissions(prisma, admitted)
    assert.equal(payroll.has('peopleView'), false)
    assert.equal(payroll.has('runApprove'), false)
    person = manager.id
    assert.equal((await edit('finance', false, member.id)).statusCode, 200)
    assert.equal((await edit('finance', true)).statusCode, 200)
    person = member.id
    assert.equal((await finance()).statusCode, 403)
    person = manager.id
    assert.equal((await edit('projects', false)).statusCode, 200)
    assert.equal((await edit('finance', null, member.id)).statusCode, 200)
    person = member.id
    assert.equal((await finance()).statusCode, 200)
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/tasks/projects' })).statusCode, 403)
    person = manager.id
    assert.equal((await edit('search', false)).statusCode, 200)
    person = member.id
    assert.equal((await app.inject('/api/v1/messaging/search')).statusCode, 403)
    assert.equal((await app.inject('/api/v1/messaging/channels/one/messages/search')).statusCode, 200)
    const reader = { organizationId: org.id, teamId: selected, userId: person }
    const delivery = createRealtimeDeliveryEntitlements(prisma)
    const event = { event: 'task.activity', data: { projectId: project.id } }
    assert.equal(await canReadUserEvent(reader, event, delivery), false)
    assert.equal(await canReadUserEvent({ ...reader, teamId: b.id }, event, delivery), true)
    assert.equal(await canReadUserEvent(reader, { event: 'message.new', data: {} }, delivery), true)
    for (const path of ['/api/v1/messaging/channels', '/api/v1/knowledge']) assert.equal((await app.inject(path)).statusCode, 200)
  } finally {
    await app.close()
    await prisma.teamSectionRule.deleteMany({ where: { teamId: { in: teams.map(t => t.id) } } })
    await prisma.teamMember.deleteMany({ where: { teamId: { in: teams.map(t => t.id) } } })
    await prisma.team.deleteMany({ where: { projectId: project.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(u => u.id) } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})
