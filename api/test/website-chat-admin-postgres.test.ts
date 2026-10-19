import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { readCanonicalAgentCore } from '@nessie/knowledge'
import { WebsiteChatKeyRotationSchema, WebsiteChatWidgetSchema } from '@nessie/schemas'
import { SUPPORT_AGENT_NAME, SUPPORT_AGENT_TOOLS, SUPPORT_PROMPT } from '@nessie/team-admin'

import {
  createChat,
  send,
  visitorConversation,
  websiteChatApp,
  withWebsiteChatFixture,
  type WebsiteChatFixture,
} from './website-chat-admin-fixture.js'

/*
 * The website chat's admin routes (docs/plans/2026-10-16-website-chat/api.md →
 * Admin routes): made in the selected team by an administrator, read in the
 * contract's exact shape, patched under a revision guard, rekeyed, removed,
 * folders offered from the team alone, and the team's one Support agent.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const widgetUrl = (endpointId: string, rest = '') => `/api/comms/website-chat/${endpointId}${rest}`

const space = (
  fixture: WebsiteChatFixture,
  name: string,
  projectId = fixture.projectId,
  facts: { visibility?: 'organization' | 'project'; restricted?: boolean } = {},
) => fixture.prisma.knowledgeSpace.create({ data: {
  name, organizationId: fixture.organizationId, projectId, visibility: facts.visibility ?? 'organization',
  createdBy: fixture.adminId, ...(facts.restricted ? { sensitivityTier: 'restricted' as const } : {}),
} }).then((row) => row.id)

databaseTest('an administrator creates a website chat in the selected team; a member cannot', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    const memberApp = websiteChatApp(fixture, fixture.memberId, ['member'])
    try {
      const refused = await memberApp.inject(send('POST', '/api/comms/website-chat', { label: 'Website' }))
      assert.deepEqual([refused.statusCode, refused.json().error.code], [403, 'FORBIDDEN'])

      const endpointId = await createChat(app, { label: 'Help centre', domain: 'Shop.Example.com' })
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: endpointId }, include: { grants: true, websiteChat: true, activities: true },
      })
      assert.equal(endpoint.provider, 'web')
      assert.equal(endpoint.teamId, fixture.teamId, 'the selected team owns it')
      assert.equal(endpoint.status, 'active')
      assert.equal(endpoint.label, 'Help centre')
      assert.equal(endpoint.address, 'shop.example.com')
      assert.match(endpoint.externalAccountId, /^wc_[A-Za-z0-9_-]{24}$/)
      assert.equal(endpoint.websiteChat?.key, endpoint.externalAccountId)
      assert.deepEqual(endpoint.grants.map((grant) => [grant.userId, grant.role]), [[fixture.adminId, 'manager']])
      assert.equal(endpoint.websiteChat?.crmIdentityUserId, fixture.adminId)
      assert.deepEqual(endpoint.activities.map((row) => row.kind), ['website_chat_changed'])

      const read = await app.inject({ method: 'GET', url: widgetUrl(endpointId) })
      assert.equal(read.statusCode, 200, read.body)
      const widget = WebsiteChatWidgetSchema.parse(read.json().data)
      assert.deepEqual(read.json().data, widget, 'exactly the contract, nothing more')
      assert.equal(widget.scriptUrl, 'https://api.example.test/api/widget/v1/chat.js')
      assert.deepEqual(widget.limits, { allowedDomains: ['shop.example.com'], autoRepliesPerDay: 200, autoRepliesPaused: false })
      assert.equal(widget.appearance.accent, '#0266fa')
      assert.deepEqual(widget.crmIdentity, { userId: fixture.adminId, name: 'Website admin' })
      assert.equal(widget.supportAgent, null)
      assert.equal(widget.teamName, 'Support')
      assert.deepEqual(widget.seen, { lastSeenAt: null, lastOrigin: null, refused: null })
      assert.equal(widget.autoRepliesToday, 0)

      const plain = await createChat(app)
      assert.equal((await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: plain } })).address, '')
      const unmanaged = await memberApp.inject({ method: 'GET', url: widgetUrl(endpointId) })
      assert.equal(unmanaged.statusCode, 404, 'a member who does not manage it is told it does not exist')
    } finally {
      await app.close()
      await memberApp.close()
    }
  })
})

databaseTest('the read counts today, names who was refused, and drops a folder that left the team', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const help = await space(fixture, 'Help centre')
      const moved = await space(fixture, 'Moved away')
      const now = new Date()
      await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId }, data: {
        answerSpaceIds: [moved, help],
        autoRepliesDay: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
        autoRepliesCount: 12,
        lastSeenAt: now, lastSeenOrigin: 'https://shop.example.com',
        refusedOrigin: 'https://shop.example.io', refusedAt: now,
      } })
      await fixture.prisma.knowledgeSpace.update({ where: { id: moved }, data: { projectId: fixture.otherProjectId } })
      const widget = WebsiteChatWidgetSchema.parse((await app.inject({ method: 'GET', url: widgetUrl(endpointId) })).json().data)
      assert.deepEqual(widget.answerSources, [{ spaceId: help, name: 'Help centre' }])
      assert.equal(widget.autoRepliesToday, 12)
      assert.deepEqual(widget.seen, {
        lastSeenAt: now.toISOString(), lastOrigin: 'https://shop.example.com',
        refused: { origin: 'https://shop.example.io', at: now.toISOString() },
      })
      await fixture.prisma.commsWebsiteChatWidget.update({ where: { endpointId }, data: {
        autoRepliesDay: new Date(Date.UTC(2020, 0, 1)),
      } })
      const yesterday = (await app.inject({ method: 'GET', url: widgetUrl(endpointId) })).json().data
      assert.equal(yesterday.autoRepliesToday, 0, "another day's count is not today's")
    } finally {
      await app.close()
    }
  })
})

databaseTest('a patch merges, renames, refuses a stale revision with the live widget and a foreign folder', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const { conversation } = await visitorConversation(fixture, endpointId)
      const help = await space(fixture, 'Help centre')
      const pricing = await space(fixture, 'Pricing')
      const foreign = await space(fixture, 'Sales playbook', fixture.otherProjectId)
      // The manager made both, so reads both; neither is offered.
      await space(fixture, 'Roadmap', fixture.projectId, { visibility: 'project' })
      const payroll = await space(fixture, 'Payroll', fixture.projectId, { restricted: true })

      const candidates = await app.inject({ method: 'GET', url: widgetUrl(endpointId, '/folder-candidates') })
      assert.equal(candidates.statusCode, 200, candidates.body)
      assert.deepEqual(candidates.json().data.spaces, [
        { spaceId: help, name: 'Help centre', visibility: 'organization' },
        { spaceId: pricing, name: 'Pricing', visibility: 'organization' },
      ], 'the team’s folders shared with all of it, never another team’s, a project’s or a restricted one')
      // Standing in their other team, the manager reaches neither this chat nor its folders: the
      // Clients routes see the selected team only, so a folder is only ever picked from the chat's own team.
      const elsewhere = websiteChatApp({ ...fixture, teamId: fixture.otherTeamId }, fixture.adminId)
      try {
        const fromSales = await elsewhere.inject({ method: 'GET', url: widgetUrl(endpointId, '/folder-candidates') })
        assert.deepEqual([fromSales.statusCode, fromSales.json().error.code], [404, 'NOT_FOUND'])
        const salesPick = await elsewhere.inject(send('PATCH', widgetUrl(endpointId), {
          revision: 0, answerSources: [{ spaceId: foreign }],
        }))
        assert.deepEqual([salesPick.statusCode, salesPick.json().error.code], [404, 'NOT_FOUND'])
      } finally {
        await elsewhere.close()
      }

      const patched = await app.inject(send('PATCH', widgetUrl(endpointId), {
        revision: 0,
        label: 'nessie.works',
        appearance: { accent: '#0b172a', shape: 'pill' },
        intake: { email: 'required' },
        answerSources: [{ spaceId: pricing }, { spaceId: help }],
      }))
      assert.equal(patched.statusCode, 200, patched.body)
      const widget = WebsiteChatWidgetSchema.parse(patched.json().data)
      assert.equal(widget.revision, 1)
      assert.equal(widget.label, 'nessie.works')
      assert.equal(widget.appearance.accent, '#0b172a')
      assert.equal(widget.appearance.shape, 'pill')
      assert.equal(widget.appearance.label, 'Chat with us', 'what the patch did not name stays')
      assert.equal(widget.intake.email, 'required')
      assert.equal(widget.intake.name, 'optional')
      assert.deepEqual(widget.answerSources.map((source) => source.name), ['Pricing', 'Help centre'])
      assert.equal((await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })).label,
        'nessie.works', 'the label renames the channel')
      const fenced = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
      assert.equal(fenced.sendFenceRevision, 2, 'new folders fence a run that read the old ones')
      const activity = await fixture.prisma.commsActivity.findFirstOrThrow({
        where: { endpointId, kind: 'website_chat_changed', NOT: { detail: { equals: { created: true } } } },
      })
      assert.deepEqual(activity.detail, {
        changed: ['label', 'appearance.shape', 'appearance.accent', 'intake.email', 'answerSources'],
      }, 'the keys that changed, never their values')

      const stale = await app.inject(send('PATCH', widgetUrl(endpointId), { revision: 0, label: 'Older tab' }))
      assert.deepEqual([stale.statusCode, stale.json().error.code], [409, 'REVISION_STALE'])
      assert.deepEqual(stale.json().error.details.widget, widget, 'the live widget, for the page to adopt')

      const foreignPick = await app.inject(send('PATCH', widgetUrl(endpointId), {
        revision: 1, answerSources: [{ spaceId: help }, { spaceId: foreign }],
      }))
      assert.deepEqual([foreignPick.statusCode, foreignPick.json().error.code], [409, 'FOLDER_NOT_AVAILABLE'])
      const unknown = await app.inject(send('PATCH', widgetUrl(endpointId), {
        revision: 1, answerSources: [{ spaceId: randomUUID() }],
      }))
      assert.deepEqual([unknown.statusCode, unknown.json().error.code], [409, 'FOLDER_NOT_AVAILABLE'])
      const restrictedPick = await app.inject(send('PATCH', widgetUrl(endpointId), {
        revision: 1, answerSources: [{ spaceId: payroll }],
      }))
      assert.deepEqual([restrictedPick.statusCode, restrictedPick.json().error.code], [409, 'FOLDER_NOT_AVAILABLE'])

      const invalid = await app.inject(send('PATCH', widgetUrl(endpointId), { revision: 1, appearance: { accent: 'blue' } }))
      assert.equal(invalid.statusCode, 400)
      const same = await app.inject(send('PATCH', widgetUrl(endpointId), { revision: 1, appearance: { accent: '#0b172a' } }))
      assert.equal(same.json().data.revision, 1, 'a patch that changes nothing writes nothing')
    } finally {
      await app.close()
    }
  })
})

databaseTest('limits move the address and the send fence; a new key retires the old one', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const { conversation } = await visitorConversation(fixture, endpointId)
      const limited = await app.inject(send('PATCH', widgetUrl(endpointId), {
        revision: 0, limits: { allowedDomains: ['nessie.works', '*.nessie.works'], autoRepliesPaused: true },
      }))
      assert.equal(limited.statusCode, 200, limited.body)
      assert.deepEqual(limited.json().data.limits,
        { allowedDomains: ['nessie.works', '*.nessie.works'], autoRepliesPerDay: 200, autoRepliesPaused: true })
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
      assert.equal(endpoint.address, 'nessie.works', 'the first allowed domain is the channel’s address')
      assert.equal((await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } }))
        .sendFenceRevision, 2)

      const before = endpoint.externalAccountId
      const rotated = await app.inject(send('POST', widgetUrl(endpointId, '/key'), {}))
      assert.equal(rotated.statusCode, 200, rotated.body)
      const answer = WebsiteChatKeyRotationSchema.parse(rotated.json().data)
      assert.notEqual(answer.key, before)
      assert.match(answer.key, /^wc_[A-Za-z0-9_-]{24}$/)
      assert.equal(answer.revision, 2)
      assert.equal(answer.scriptUrl, 'https://api.example.test/api/widget/v1/chat.js')
      const rekeyed = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: endpointId }, include: { websiteChat: true },
      })
      assert.equal(rekeyed.externalAccountId, answer.key)
      assert.equal(rekeyed.websiteChat?.key, answer.key)
      assert.equal((await fixture.prisma.commsWebsiteChatWidget.count({ where: { key: before } })), 0)
      assert.equal((await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } }))
        .sendFenceRevision, 3)
    } finally {
      await app.close()
    }
  })
})

databaseTest('a manager takes over the CRM identity, which clears its problem; nobody else can', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    // A second administrator, who manages the chat only once given a manager grant on it.
    await fixture.prisma.organizationMember.updateMany({
      where: { organizationId: fixture.organizationId, userId: fixture.memberId }, data: { role: 'admin' },
    })
    const memberApp = websiteChatApp(fixture, fixture.memberId)
    try {
      const endpointId = await createChat(app)
      // The capture found the creator can no longer act for the team (the worker's claim, written here directly).
      const since = new Date('2026-10-18T08:00:00.000Z')
      await fixture.prisma.commsWebsiteChatWidget.update({
        where: { endpointId },
        data: { crmIdentityProblem: 'identity_lost', crmIdentityProblemAt: since, crmIdentityHealthRevision: 1 },
      })
      const read = WebsiteChatWidgetSchema.parse((await app.inject({ method: 'GET', url: widgetUrl(endpointId) }))
        .json().data)
      assert.deepEqual(read.crmIdentityProblem, { reason: 'identity_lost', since: since.toISOString() })
      assert.deepEqual(read.crmIdentity, { userId: fixture.adminId, name: 'Website admin' })

      const outsider = await memberApp.inject(send('POST', widgetUrl(endpointId, '/crm-identity'), {}))
      assert.equal(outsider.statusCode, 404, 'somebody who does not manage the channel is told it does not exist')

      await fixture.prisma.commsEndpointGrant.create({ data: {
        endpointId, userId: fixture.memberId, role: 'manager', grantedByUserId: fixture.adminId,
      } })
      const taken = await memberApp.inject(send('POST', widgetUrl(endpointId, '/crm-identity'), {}))
      assert.equal(taken.statusCode, 200, taken.body)
      const widget = WebsiteChatWidgetSchema.parse(taken.json().data)
      assert.deepEqual(widget.crmIdentity, { userId: fixture.memberId, name: 'Website member' })
      assert.equal(widget.crmIdentityProblem, null)
      assert.equal(widget.revision, read.revision + 1, 'an open page adopts the change')
      const row = await fixture.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId } })
      assert.deepEqual([row.crmIdentityProblem, row.crmIdentityProblemAt, row.crmIdentityHealthRevision],
        [null, null, 1], 'the next problem is a new transition with a new alert')
      const changes = await fixture.prisma.commsActivity.findMany({
        where: { endpointId, kind: 'website_chat_changed' }, orderBy: { createdAt: 'asc' },
      })
      assert.deepEqual(changes.at(-1)?.detail, { changed: ['crmIdentity'] })
      assert.equal(changes.at(-1)?.actorUserId, fixture.memberId)

      await app.inject(send('DELETE', widgetUrl(endpointId), { remove: true }))
      const removed = await app.inject(send('POST', widgetUrl(endpointId, '/crm-identity'), {}))
      assert.deepEqual([removed.statusCode, removed.json().error.code], [409, 'CHANNEL_REMOVED'])
    } finally {
      await app.close()
      await memberApp.close()
    }
  })
})

databaseTest('removing disconnects the channel, keeps the widget and refuses later writes', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const noBody = await app.inject(send('DELETE', widgetUrl(endpointId), {}))
      assert.equal(noBody.statusCode, 400, 'removal says so explicitly')
      const removed = await app.inject(send('DELETE', widgetUrl(endpointId), { remove: true }))
      assert.deepEqual([removed.statusCode, removed.json().data], [200, { removed: true }])
      const again = await app.inject(send('DELETE', widgetUrl(endpointId), { remove: true }))
      assert.deepEqual(again.json().data, { removed: true })
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: endpointId }, include: { websiteChat: true },
      })
      assert.equal(endpoint.status, 'disconnected')
      assert.ok(endpoint.websiteChat, 'the widget row stays so the page can say what it was')
      assert.equal(await fixture.prisma.commsActivity.count({ where: { endpointId, kind: 'endpoint_disconnected' } }), 1)
      const read = await app.inject({ method: 'GET', url: widgetUrl(endpointId) })
      assert.equal(read.statusCode, 200)
      const patch = await app.inject(send('PATCH', widgetUrl(endpointId), { revision: 0, label: 'Back' }))
      assert.deepEqual([patch.statusCode, patch.json().error.code], [409, 'CHANNEL_REMOVED'])
      const rekey = await app.inject(send('POST', widgetUrl(endpointId, '/key'), {}))
      assert.deepEqual([rekey.statusCode, rekey.json().error.code], [409, 'CHANNEL_REMOVED'])
      const foreignOrigin = await app.inject({
        method: 'POST', url: '/api/comms/website-chat',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        payload: JSON.stringify({ label: 'Website' }),
      })
      assert.deepEqual([foreignOrigin.statusCode, foreignOrigin.json().error.code], [403, 'ORIGIN_FORBIDDEN'])
    } finally {
      await app.close()
    }
  })
})

databaseTest('Support: one agent per team, reused by a second chat, answering automatically, once', async () => {
  await withWebsiteChatFixture(async (fixture) => {
    const app = websiteChatApp(fixture, fixture.adminId)
    try {
      const first = await createChat(app, { label: 'Website' })
      const second = await createChat(app, { label: 'Docs' })
      const enabled = await app.inject(send('POST', widgetUrl(first, '/support'), {}))
      assert.equal(enabled.statusCode, 200, enabled.body)
      const { agentId } = enabled.json().data
      assert.deepEqual(enabled.json().data, { agentId, name: SUPPORT_AGENT_NAME, mode: 'auto' })

      const agent = await fixture.prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
      assert.equal(agent.teamId, fixture.teamId)
      assert.equal(agent.visibility, 'team')
      assert.equal(agent.agentKind, 'shared')
      assert.equal(agent.ownerUserId, fixture.adminId, 'the manager who pressed it owns it')
      const policy = agent.toolPolicy as Record<string, boolean>
      assert.deepEqual(Object.keys(policy).filter((key) => policy[key]).sort(), [...SUPPORT_AGENT_TOOLS].sort())
      assert.equal(policy.web_search, false, 'every other builtin is off')
      const core = await readCanonicalAgentCore(fixture.prisma, fixture.fileService, {
        agentId, organizationId: fixture.organizationId,
      })
      assert.equal(core?.systemPrompt, SUPPORT_PROMPT, 'its instructions are its canonical AGENTS.md')

      const access = await fixture.prisma.commsEndpointAgentAccess.findUniqueOrThrow({
        where: { endpointId_agentId: { endpointId: first, agentId } },
      })
      assert.equal(access.mode, 'auto')
      assert.equal(access.grantedByUserId, fixture.adminId)
      assert.equal((await fixture.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: first } }))
        .supportAgentId, agentId)
      const widget = (await app.inject({ method: 'GET', url: widgetUrl(first) })).json().data
      assert.deepEqual(widget.supportAgent, { agentId, name: SUPPORT_AGENT_NAME })

      const activities = () => fixture.prisma.commsActivity.count({ where: { endpointId: first } })
      const before = await activities()
      const pressedAgain = await app.inject(send('POST', widgetUrl(first, '/support'), {}))
      assert.deepEqual(pressedAgain.json().data, enabled.json().data)
      assert.equal(await activities(), before, 'a second press changes nothing')

      const reused = await app.inject(send('POST', widgetUrl(second, '/support'), {}))
      assert.equal(reused.statusCode, 200, reused.body)
      assert.equal(reused.json().data.agentId, agentId, 'the team’s other chat reuses its Support agent')
      assert.equal(await fixture.prisma.agent.count({
        where: { organizationId: fixture.organizationId, name: SUPPORT_AGENT_NAME, deletedAt: null },
      }), 1)
      assert.equal((await fixture.prisma.commsEndpointAgentAccess.findUniqueOrThrow({
        where: { endpointId_agentId: { endpointId: second, agentId } },
      })).mode, 'auto')

      const fin = await fixture.prisma.agent.create({ data: {
        organizationId: fixture.organizationId, teamId: fixture.teamId, ownerUserId: fixture.adminId,
        name: 'Fin', role: 'assistant', visibility: 'team',
      } })
      const answered = await createChat(app, { label: 'Answered' })
      await fixture.prisma.commsEndpointAgentAccess.create({ data: {
        organizationId: fixture.organizationId, endpointId: answered, agentId: fin.id, mode: 'draft',
        grantedByUserId: fixture.adminId,
      } })
      const busy = await app.inject(send('POST', widgetUrl(answered, '/support'), {}))
      assert.deepEqual([busy.statusCode, busy.json().error.code, busy.json().error.details],
        [409, 'RESPONDER_EXISTS', { agentName: 'Fin' }])
      assert.equal((await fixture.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: answered } }))
        .supportAgentId, null, 'nothing is recorded while another agent answers')

      await fixture.prisma.agent.update({ where: { id: agentId }, data: { deletedAt: new Date() } })
      const own = await fixture.prisma.agent.create({ data: {
        organizationId: fixture.organizationId, teamId: fixture.teamId, ownerUserId: fixture.adminId,
        name: 'Support', role: 'assistant', visibility: 'team',
      } })
      const third = await createChat(app, { label: 'Shop' })
      const other = await fixture.prisma.agent.create({ data: {
        organizationId: fixture.organizationId, teamId: fixture.teamId, ownerUserId: fixture.adminId,
        name: 'Website Support', role: 'another assistant', visibility: 'team',
      } })
      const bothTaken = await app.inject(send('POST', widgetUrl(third, '/support'), {}))
      assert.deepEqual([bothTaken.statusCode, bothTaken.json().error.code], [409, 'AGENT_NAME_CONFLICT'])
      await fixture.prisma.agent.update({ where: { id: other.id }, data: { deletedAt: new Date() } })
      const dedicated = await app.inject(send('POST', widgetUrl(third, '/support'), {}))
      assert.equal(dedicated.statusCode, 200, dedicated.body)
      assert.deepEqual(dedicated.json().data.name, 'Website Support')
      assert.notEqual(dedicated.json().data.agentId, own.id,
        'an existing Support with its own instructions is never taken over')
      assert.notEqual(dedicated.json().data.agentId, agentId, 'an archived Support agent is never reused')
      assert.equal((await fixture.prisma.agent.findUniqueOrThrow({ where: { id: own.id } })).role, 'assistant')
      const fourth = await createChat(app, { label: 'Another site' })
      const reusedDedicated = await app.inject(send('POST', widgetUrl(fourth, '/support'), {}))
      assert.equal(reusedDedicated.json().data.agentId, dedicated.json().data.agentId)
    } finally {
      await app.close()
    }
  })
})
