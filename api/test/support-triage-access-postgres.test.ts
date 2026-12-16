import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { metaApp, metaRouteDeps, mutation, withMetaFixture } from './comms-meta-fixture.js'
import { reauthorizeAgentTrigger } from '../src/services/trigger-reauthorize.js'
import { supportFixture } from './support-triage-fixture.js'
import { listConversationTickets, withClientConversation } from '../src/services/comms/conversation-tickets.js'
import { supportRoute, SupportUnavailable, updateAgentTrigger } from '@nessie/team-admin'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { resumeAgentTrigger } from '../src/services/trigger-crud.js'
import { readCustomerTicketRows } from '../src/services/comms/customer-tickets.js'
import { actor } from './comms-fixture.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('revocation hides the source identifier and refuses the same report on replay', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    await s.submit({ ...s.second, action: 'attach', taskId, reason: 'Also reproduced on another channel' })
    const id = s.first.conversationId
    const read = () => withClientConversation(f.prisma, s.person, { id: taskId })
    assert.ok(JSON.stringify(await read()).includes(id))
    const project = await f.prisma.project.create({ data: { organizationId: f.organizationId, name: 'Sibling' } })
    const sibling = await f.prisma.team.create({ data: { projectId: project.id, name: 'Sibling' } })
    await f.prisma.teamMember.create({ data: { teamId: sibling.id, userId: f.memberId } })
    const wrongTeam = actor(f.organizationId, f.memberId, sibling.id)
    await assert.rejects(listConversationTickets(f.prisma, wrongTeam, id))
    assert.ok(!JSON.stringify(await withClientConversation(f.prisma, wrongTeam, { id: taskId })).includes(id))
    await f.prisma.commsEndpoint.update({ where: { id: f.facebookEndpointId }, data: { grantRequired: true } })
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.facebookEndpointId } })
    const after = await read()
    assert.ok('supportSources' in after)
    assert.equal(after.supportSources.restricted, 1)
    assert.deepEqual(after.supportSources.sources, [
      { conversationId: s.second.conversationId, channel: 'Harbour Books IG', summaries: ['Also reproduced on another channel'] },
    ])
    assert.ok(!JSON.stringify(after).includes(id))
    assert.ok(!JSON.stringify(after).includes(f.facebookEndpointId))
    await assert.rejects(s.submit(s.first))
    await assert.rejects(listConversationTickets(f.prisma, s.person, id))
  })
})

db('an unrelated ticket, wrong message or destination cannot be selected', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const other = await f.prisma.task.create({ data: { organizationId: f.organizationId, projectId: s.projectId,
      boardId: s.board.id, title: 'Unrelated' } })
    await assert.rejects(s.submit({ ...s.first, action: 'attach', taskId: other.id }))
    await assert.rejects(s.submit({ ...s.first, messageId: s.second.messageId }))
    await assert.rejects(s.submit({ ...s.first, taskId: randomUUID() }))
    await f.prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: new Date() } })
    await assert.rejects(s.submit(s.first))
  })
})

db('withdrawal removes the sole association from Inbox and CRM before paging or counting', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const authority = await prisma.commsCrmAuthority.create({ data: {
      organizationId, teamId, provider: 'deepcrm', connectionRef: randomUUID() } })
    const contact = await prisma.commsContact.findFirstOrThrow({ where: { organizationId, teamId } })
    await prisma.commsContactRecordLink.create({ data: { contactId: contact.id, authorityId: authority.id,
      recordType: 'person', providerRecordId: 'abc', source: 'manual' } })
    const related = () => readCustomerTicketRows(prisma, s.person,
      { provider: 'deepcrm', recordId: 'abc' }, { take: 1, after: null })
    assert.equal((await related())[0]?.taskId, taskId)
    const inbox = () => listConversationTickets(prisma, s.person, s.first.conversationId)
    assert.equal((await inbox()).tickets[0]?.taskId, taskId)
    await prisma.commsMessage.update({ where: { id: s.first.messageId }, data: { providerDeletedAt: new Date() } })
    assert.deepEqual(await inbox(), { hidden: 0, tickets: [] })
    assert.deepEqual(await related(), [])
    const detail = await withClientConversation(prisma, s.person, { id: taskId })
    assert.ok('supportSources' in detail)
    assert.deepEqual(detail.supportSources, { triage: 'pending', restricted: 1, sources: [] })
    await prisma.commsMessage.delete({ where: { id: s.first.messageId } })
    assert.deepEqual(await inbox(), { hidden: 0, tickets: [] })
    assert.deepEqual(await related(), [])
  })
})

db('the second admin resuming a route replaces its authorizer and live UOA denial closes it', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId, outsiderId: userId, facebookEndpointId: endpointId } = f
    const s = await supportFixture(f)
    const scope = { organizationId, triggerId: s.triggerId }
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
    await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: {
      config: { ...trigger.config as object, authorizerOrigin: { organizationId, teamId, userId: f.memberId } },
    } })
    await updateAgentTrigger(prisma, scope, { enabled: false }, { editor: { userId: f.memberId } })
    const uoaIdentity = { subject: 'editor', organizationId: randomUUID(), teamId: randomUUID(),
      tokenVersion: 1, assuranceCredentialId: randomUUID() }
    await updateAgentTrigger(prisma, scope, { enabled: true }, { editor: { userId, uoaIdentity } })
    const edited = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
    assert.deepEqual((edited.config as Record<string, unknown>)['authorizerOrigin'],
      { organizationId, teamId, userId, uoaIdentity })
    await updateAgentTrigger(prisma, scope, { enabled: false }, { editor: { userId } })
    await resumeAgentTrigger(prisma, scope, { userId: f.memberId })
    assert.equal((await supportRoute(prisma, { ...scope, teamId, endpointId })).userId, f.memberId)
    await updateAgentTrigger(prisma, scope, { enabled: false }, { editor: { userId: f.memberId } })
    await resumeAgentTrigger(prisma, scope, { userId, uoaIdentity })
    const saved = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
    assert.equal((saved.config as Record<string, unknown>)['installedByUserId'], userId)
    const origin = { organizationId, teamId, userId, uoaIdentity }
    assert.deepEqual((saved.config as Record<string, unknown>)['authorizerOrigin'], origin)
    await prisma.organization.update({ where: { id: organizationId },
      data: { externalOrgId: uoaIdentity.organizationId } })
    await prisma.team.update({ where: { id: teamId }, data: {
      externalOrgId: uoaIdentity.organizationId, externalTeamId: uoaIdentity.teamId } })
    const route = (decision: object) => supportRoute(prisma, { ...scope, teamId, endpointId,
      admission: (async input => {
        assert.deepEqual(input, origin)
        return decision
      }) as HumanAuthorityAdmission })
    const allowed = (organizationRole: string) => ({ status: 'allowed', entitlements: {
      kind: 'uoa', userId, organizationId, organizationRole, teamIds: [teamId], teamRoles: { [uoaIdentity.teamId]: 'member' },
    } })
    assert.equal((await route(allowed('admin'))).userId, userId)
    await assert.rejects(route({ status: 'denied' }), SupportUnavailable)
    await assert.rejects(route({ status: 'unavailable' }), /UOA_AUTHORIZATION_UNAVAILABLE/)
    await assert.rejects(route(allowed('member')), SupportUnavailable)
  })
})

db('removing a channel grant sends a team refresh without identifiers and hides the open ticket source', async () => {
  await withMetaFixture(async f => {
    const { prisma, memberId, organizationId, teamId, outsiderId: userId, facebookEndpointId: endpointId } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { grantRequired: true } })
    await prisma.commsEndpointGrant.create({ data: { userId, endpointId, role: 'responder', grantedByUserId: memberId } })
    const read = () => withClientConversation(prisma, actor(organizationId, userId, teamId), { id: taskId })
    assert.ok(JSON.stringify(await read()).includes(s.first.conversationId))
    const app = metaApp()
    const deps = metaRouteDeps(f, memberId)
    const sent: unknown[] = []
    deps.realtimeHub = { publishWs: async (scope: unknown, message: unknown) => {
      sent.push({ scope, message })
    } } as typeof deps.realtimeHub
    registerCustomerCommsEndpointRoutes(app, deps)
    try {
      const response = await app.inject(mutation('DELETE',
        '/api/v1/comms/endpoints/' + endpointId + '/grants/' + userId, { remove: true }))
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(sent, [{ scope: [{ kind: 'team', organizationId, teamId }],
        message: { event: 'comms.contacts.updated', data: {} } }])
      const detail = await read()
      assert.ok('supportSources' in detail)
      assert.deepEqual(detail.supportSources, { sources: [], restricted: 1, triage: 'pending' })
    } finally {
      await app.close()
    }
  })
})

db('Support takeover rechecks the route and stamps the new manager and payer together', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId, outsiderId: userId, facebookEndpointId: endpointId } = f
    const s = await supportFixture(f)
    const where = { id: s.triggerId }
    const previous = await prisma.agentTrigger.findUniqueOrThrow({ where })
    const oldOrigin = { organizationId, teamId, userId: f.memberId }
    await prisma.agentTrigger.update({ where, data: { status: 'needs_reauthorization', enabled: false,
      config: { ...previous.config as object, authorizerOrigin: oldOrigin } } })
    const actorContext = actor(organizationId, userId, teamId)
    const takeover = () => reauthorizeAgentTrigger(prisma, {
      actorContext, isOrganizationAdmin: true, triggerId: s.triggerId, takeOver: true,
    })
    await prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'protected' } })
    const refusal = await takeover()
    assert.equal(refusal.kind, 'error')
    assert.equal(refusal.code, 'TRIGGER_TARGET_UNREACHABLE')
    const paused = await prisma.agentTrigger.findUniqueOrThrow({ where })
    assert.equal(paused.status, 'needs_reauthorization')
    assert.deepEqual((paused.config as Record<string, unknown>)['authorizerOrigin'], oldOrigin)
    await prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'public' } })
    const result = await takeover()
    assert.equal(result.kind, 'ok', JSON.stringify(result))
    const saved = await prisma.agentTrigger.findUniqueOrThrow({ where })
    const config = saved.config as Record<string, unknown>
    assert.equal(config['installedByUserId'], userId)
    assert.deepEqual(config['authorizerOrigin'], { organizationId, teamId, userId })
    assert.equal((await supportRoute(prisma, { organizationId, teamId, endpointId })).userId, userId)
  })
})

db('withdrawal hides one summary even when a second report keeps the same conversation readable', async () => {
  await withMetaFixture(async f => {
    const { prisma } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const { conversationId, messageId } = s.first
    const { streamId } = await prisma.commsMessage.findUniqueOrThrow({ where: { id: messageId } })
    const second = await prisma.commsMessage.create({ data: { streamId, conversationId,
      occurredAt: new Date(), body: 'Still blocked', kind: 'inbound' } })
    await s.submit({ conversationId, messageId: second.id, action: 'attach', taskId, reason: 'Source-only marker' })
    const read = async () => withClientConversation(prisma, s.person,
      await prisma.task.findUniqueOrThrow({ where: { id: taskId } }))
    assert.match(JSON.stringify(await read()), /Source-only marker/)
    await prisma.commsMessage.update({ where: { id: second.id }, data: { providerDeletedAt: new Date() } })
    const detail = await read()
    assert.doesNotMatch(JSON.stringify(detail), /Source-only marker/)
    assert.ok('supportSources' in detail)
    assert.deepEqual(detail.supportSources.sources[0]?.summaries, [s.first.reason])
  })
})
