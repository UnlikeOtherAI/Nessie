import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema, WebsiteChatPublicConfigSchema } from '@nessie/schemas'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { prepareWebsiteChatIdentity } from '../src/services/comms/website-chat/identity.js'
import { prepareWebsiteChatAuthority } from '../src/services/comms/website-chat/authority.js'
import { rotateWebsiteChatKey } from '../src/services/comms/website-chat/lifecycle.js'
import { patchWebsiteChat } from '../src/services/comms/website-chat/patch.js'
import { mintVisitorToken } from '../src/services/comms/website-chat-public/conversation.js'
import { send } from './website-chat-admin-fixture.js'
import { withWebsiteChatBoundFixture } from './website-chat-bound-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound widget admin reads current nullable labels and patches without durable profiles or memberships', async () =>
  withWebsiteChatBoundFixture(async f => {
    const url = `/api/comms/website-chat/${f.endpoint.id}`
    const initial = await f.admin.inject(url)
    assert.equal(initial.statusCode, 200, initial.body)
    assert.equal(initial.json().data.teamName, null)
    assert.deepEqual(initial.json().data.crmIdentity, { userId: f.crmUserId, name: null })
    f.state.teamName = 'Current Support'
    f.state.personName = 'Current Person'
    const patched = await f.admin.inject(send('PATCH', url, { revision: 0, appearance: { title: 'Welcome' } }))
    assert.equal(patched.statusCode, 200, `${patched.body}\n${f.errorStacks.join("\n")}`)
    assert.equal(patched.json().data.revision, 1)
    assert.equal(patched.json().data.teamName, f.state.teamName)
    assert.deepEqual(patched.json().data.crmIdentity, { userId: f.crmUserId, name: f.state.personName })
    const stale = await f.admin.inject(send('PATCH', url, { revision: 0, label: 'Stale' }))
    assert.equal(stale.statusCode, 409, stale.body)
    assert.equal(stale.json().error.details.widget.revision, 1)
    f.state.hasCrmPerson = false
    assert.deepEqual((await f.admin.inject(url)).json().data.crmIdentity, { userId: f.crmUserId, name: null })
    assert.equal((await f.prisma.team.findUniqueOrThrow({ where: { id: f.team.id } })).name, null)
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
    assert.equal(await f.prisma.projectMember.count({ where: { project: { organizationId: f.organizationId } } }), 0)
    assert.equal(await f.prisma.user.count({ where: { id: { in: [f.userId, f.crmUserId] },
      OR: [{ displayName: { not: null } }, { email: { not: null } }, { avatarUrl: { not: null } }] } }), 0)
  }))

dbTest('widget admin refuses revoked, wrong-team and old-epoch readers; outages never save a patch', async () =>
  withWebsiteChatBoundFixture(async f => {
    const url = `/api/comms/website-chat/${f.endpoint.id}`
    for (const status of [403, 503]) {
      f.state.status = status
      const response = await f.admin.inject(send('PATCH', url, { revision: 0, label: 'Must not save' }))
      assert.equal(response.statusCode, status, response.body)
    }
    f.state.status = 200
    f.state.allowed = false
    assert.equal((await f.admin.inject(url)).statusCode, 403)
    f.state.allowed = true
    f.state.actor = AuthorizedActionContextSchema.parse({ ...f.actor, tenant: {
      organizationId: f.organizationId, teamId: f.otherTeam.id,
    } })
    assert.equal((await f.admin.inject(url)).statusCode, 404)
    f.state.actor = f.actor
    const identity = await prepareWebsiteChatIdentity(f.prisma, f.actor, f.endpoint.id,
      { entitlements: f.transport, roster: f.transport })
    await assert.rejects(patchWebsiteChat(f.prisma, { organizationId: f.organizationId, actorUserId: f.crmUserId,
      endpointId: f.endpoint.id, identity, patch: { revision: 0, label: 'Wrong actor' },
      scriptUrl: 'https://api.example.test/api/widget/v1/chat.js', now: new Date(),
    }), (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
    await f.prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: f.organizationId, userId: f.userId, productSlug: 'nessie',
    } }, data: { uoaTokenVersion: 2 } })
    const reads = f.state.paths.length
    await assert.rejects(patchWebsiteChat(f.prisma, { organizationId: f.organizationId, actorUserId: f.userId,
      endpointId: f.endpoint.id, identity, patch: { revision: 0, label: 'Old epoch' },
      scriptUrl: 'https://api.example.test/api/widget/v1/chat.js', now: new Date(),
    }), (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
    assert.equal(f.state.paths.length, reads, 'receipt consumption after the lock performs no provider I/O')
    assert.equal((await f.admin.inject(url)).statusCode, 403)
    const stored = await f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: f.endpoint.id } })
    assert.equal(stored.revision, 0)
    assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.endpoint.id } })).label, 'Website')
  }))

dbTest('trusted widget corruption remains a safe server error and never becomes a successful patch', async () =>
  withWebsiteChatBoundFixture(async f => {
    await f.prisma.commsWebsiteChatWidget.update({ where: { endpointId: f.endpoint.id },
      data: { appearance: { title: 42, privateDetail: 'PRIVATE_WIDGET_STATE' } } })
    const url = `/api/comms/website-chat/${f.endpoint.id}`
    for (const response of [await f.admin.inject(url),
      await f.admin.inject(send('PATCH', url, { revision: 0, label: 'Must not save' }))]) {
      assert.equal(response.statusCode, 500, `${response.body}\n${f.errorStacks.join("\n")}`)
      assert.equal(response.json().error.code, 'INTERNAL_ERROR')
      assert.equal(response.body.includes('PRIVATE_WIDGET_STATE'), false)
    }
    assert.equal((await f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
      where: { endpointId: f.endpoint.id },
    })).revision, 0)
    assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.endpoint.id } })).label, 'Website')
  }))

dbTest('public config reads only the configured exact team label and bound human replies keep their identity without names', async () =>
  withWebsiteChatBoundFixture(async f => {
    f.state.teamName = 'Public Support'
    const base = `/api/widget/v1/${f.key}`
    const headers = { origin: 'https://www.widget.test' }
    const wrongOrigin = await f.publicApp.inject({ url: `${base}/config`, headers: { origin: 'https://other.test' } })
    assert.equal(wrongOrigin.statusCode, 403)
    assert.equal(f.state.paths.length, 0, 'an unapproved website causes no provider read')
    const config = await f.publicApp.inject({ url: `${base}/config`, headers })
    assert.equal(config.statusCode, 200, config.body)
    assert.equal(config.json().responder.teamName, f.state.teamName)
    assert.equal(config.body.includes('MUST NOT DISCLOSE'), false)
    assert.equal(f.state.paths.length, 1)
    assert.ok(f.state.paths[0]?.endsWith('/teams/' + f.team.externalTeamId))
    const token = mintVisitorToken()
    const visitorId = `visitor-${randomUUID()}`
    await f.prisma.commsWebsiteChatVisitor.create({ data: {
      endpointId: f.endpoint.id, visitorId, tokenHash: token.hash, firstPageUrl: 'https://www.widget.test/help',
    } })
    const conversation = await f.prisma.commsConversation.create({ data: { organizationId: f.organizationId,
      topic: 'Visitor question', state: 'needs_reply' } })
    const stream = await f.prisma.commsStream.create({ data: { endpointId: f.endpoint.id, externalStreamId: visitorId,
      customerAddress: `web:${visitorId}`, conversations: { create: { conversationId: conversation.id } } } })
    const message = await f.prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
      kind: 'outbound', deliveryState: 'sent', body: 'A retained reply',
      authorUserId: f.userId, occurredAt: new Date(),
    } })
    f.state.paths.length = 0
    const response = await f.publicApp.inject({ url: `${base}/conversations/${conversation.id}`,
      headers: { ...headers, authorization: `Bearer ${token.token}` } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().messages.map((row: { id: string; author: string; authorName: string | null }) =>
      [row.id, row.author, row.authorName]), [[message.id, 'person', null]])
    assert.deepEqual(f.state.paths, [], 'a visitor conversation never opens a private UOA roster')
    f.state.status = 503
    assert.equal((await f.publicApp.inject({ url: `${base}/config`, headers })).statusCode, 503)
    f.state.paths.length = 0
    assert.equal((await f.publicApp.inject({ url: `${base}/conversations/${conversation.id}`,
      headers: { ...headers, authorization: `Bearer ${token.token}` } })).statusCode, 200)
    assert.deepEqual(f.state.paths, [], 'retained replies do not depend on a private profile service')
    f.state.status = 403
    assert.equal((await f.publicApp.inject({ url: `${base}/config`, headers })).statusCode, 403)
  }))

dbTest('a public widget removed during its exact-team label read cannot publish configuration or installation state', async () =>
  withWebsiteChatBoundFixture(async f => {
    f.state.teamName = 'Current Support'
    f.state.onTeamRead = async () => {
      await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id }, data: { status: 'disconnected' } })
    }
    const response = await f.publicApp.inject({ url: `/api/widget/v1/${f.key}/config`,
      headers: { origin: 'https://www.widget.test' } })
    assert.equal(response.statusCode, 404, response.body)
    assert.equal((await f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
      where: { endpointId: f.endpoint.id },
    })).firstSeenAt, null)
  }))

dbTest('bound create, rekey, remove and Support adapters carry current exact-team authority', async () =>
  withWebsiteChatBoundFixture(async f => {
    const base = `/api/comms/website-chat/${f.endpoint.id}`
    for (const status of [403, 503]) {
      f.state.status = status
      for (const request of [send('POST', '/api/comms/website-chat', { label: 'Must not create' }),
        send('POST', `${base}/key`), send('DELETE', base, { remove: true }), send('POST', `${base}/support`)]) {
        const response = await f.admin.inject(request)
        assert.equal(response.statusCode, status, response.body)
      }
      assert.equal(await f.prisma.commsEndpoint.count({ where: { organizationId: f.organizationId } }), 1)
      assert.equal(await f.prisma.agent.count({ where: { organizationId: f.organizationId } }), 0)
    }
    f.state.status = 200
    const created = await f.admin.inject(send('POST', '/api/comms/website-chat', { label: 'Second website' }))
    assert.equal(created.statusCode, 200, created.body)
    const support = await f.admin.inject(send('POST', `${base}/support`))
    assert.equal(support.statusCode, 200, `${support.body}\n${f.errorStacks.join("\n")}`)
    const agent = await f.prisma.agent.findUniqueOrThrow({ where: { id: support.json().data.agentId } })
    assert.equal(agent.teamId, f.team.id)
    assert.equal(agent.ownerUserId, f.userId)
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
    const rotated = await f.admin.inject(send('POST', `${base}/key`))
    assert.equal(rotated.statusCode, 200, rotated.body)
    assert.notEqual(rotated.json().data.key, f.key)
    const authority = await prepareWebsiteChatAuthority(f.prisma, f.actor, f.transport)
    await f.prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: f.organizationId, userId: f.userId, productSlug: 'nessie',
    } }, data: { uoaTokenVersion: 2 } })
    const reads = f.state.paths.length
    await assert.rejects(rotateWebsiteChatKey(f.prisma, { endpointId: f.endpoint.id, authority }),
      (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
    assert.equal(f.state.paths.length, reads)
    assert.equal((await f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
      where: { endpointId: f.endpoint.id },
    })).key, rotated.json().data.key)
  }))

dbTest('public configuration retains a null current team label without disclosing a private roster', async () =>
  withWebsiteChatBoundFixture(async f => {
    const response = await f.publicApp.inject({ url: `/api/widget/v1/${f.key}/config`,
      headers: { origin: 'https://www.widget.test' } })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().responder.teamName, null)
    assert.equal(response.body.includes('MUST NOT DISCLOSE'), false)
    assert.equal(f.state.paths.length, 1)
    assert.ok(f.state.paths[0]?.endsWith('/teams/' + f.team.externalTeamId))
    assert.equal((await f.prisma.team.findUniqueOrThrow({ where: { id: f.team.id } })).name, null)
  }))

dbTest('public responder state uses its recorded grantor current team standing, never copied memberships', async () =>
  withWebsiteChatBoundFixture(async f => {
    f.state.teamName = 'Current Support'
    const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, teamId: f.team.id,
      ownerUserId: f.userId, name: 'Product Support', role: 'Support', visibility: 'team', agentKind: 'shared' } })
    await f.prisma.commsEndpointAgentAccess.create({ data: { organizationId: f.organizationId,
      endpointId: f.endpoint.id, agentId: agent.id, mode: 'auto', grantedByUserId: f.userId } })
    await f.prisma.commsWebsiteChatWidget.update({ where: { endpointId: f.endpoint.id }, data: {
      limits: { allowedDomains: ['www.widget.test'], autoRepliesPaused: false, autoRepliesPerDay: 200 },
    } })
    const config = () => f.publicApp.inject({ url: `/api/widget/v1/${f.key}/config`,
      headers: { origin: 'https://www.widget.test' } })
    const allowed = await config()
    assert.equal(allowed.statusCode, 200, allowed.body)
    const liveConfig = WebsiteChatPublicConfigSchema.parse(allowed.json())
    assert.equal(liveConfig.responder.agent?.name, 'Product Support')
    assert.equal(liveConfig.availability, 'live')
    assert.equal(f.state.paths.some(path => path.endsWith('/members')), false)
    f.state.allowed = false
    const revoked = await config()
    assert.equal(revoked.statusCode, 200, revoked.body)
    const revokedConfig = WebsiteChatPublicConfigSchema.parse(revoked.json())
    assert.equal(revokedConfig.responder.agent, null)
    assert.equal(revokedConfig.availability, 'leave_message')
    f.state.allowed = true
    await f.prisma.commsEndpointGrant.delete({ where: {
      endpointId_userId: { endpointId: f.endpoint.id, userId: f.userId },
    } })
    f.state.paths.length = 0
    const ungranted = await config()
    assert.equal(ungranted.statusCode, 200, ungranted.body)
    assert.equal(WebsiteChatPublicConfigSchema.parse(ungranted.json()).responder.agent, null)
    assert.equal(f.state.paths.includes('/org/me'), false, 'a removed product grant cannot open a delegated read')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  }))
