import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { resolveAgentTriggerHolder, isAgentTriggerAccessibleToActor } from '@nessie/team-admin'
import { createAccountsHarness } from './accounts-harness.js'
import { registerAgentPageTabRoutes } from '../src/routes/agent-page-tabs.js'
import { registerAgentSkillRoutes } from '../src/routes/agent-skills.js'
import { registerAgentSpecialistRoutes } from '../src/routes/agent-specialists.js'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'
import { registerEmailTriggerSetupRoutes } from '../src/routes/trigger-email-setup.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('tab composites preserve the separate answers for owners, admins, readers and hidden agents', async t => {
  const basePrisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const sql: string[] = []
  let drained: (() => void) | undefined
  basePrisma.$on('query', event => {
    if (event.query.includes('agent_tab_count_marker')) drained?.()
    else sql.push(event.query)
  })
  const drain = async () => {
    const logged = new Promise<void>(resolve => { drained = resolve })
    await prisma.$queryRawUnsafe('SELECT 1 /* agent_tab_count_marker */')
    await logged
  }
  let triggerReadCount = 0, accountChoiceCount = 0, categoryReadCount = 0
  const prisma = basePrisma.$extends({ query: {
    agentTrigger: { findMany: ({ args, query }) => { triggerReadCount++; return query(args) } },
    platformSkillCategory: { findMany: ({ args, query }) => { categoryReadCount++; return query(args) } },
    mailboxConnection: { findMany: ({ args, query }) => { accountChoiceCount++; return query(args) } },
  } }) as unknown as PrismaClient
  const h = await createAccountsHarness(prisma, (app, deps) => {
    const reads = { ...deps,
      resolveAgentTriggerHolder: (actor: Parameters<typeof resolveAgentTriggerHolder>[1], id: string) => {
        return resolveAgentTriggerHolder(prisma, actor, id)
      },
      isTriggerAccessibleToActor: (actor: Parameters<typeof isAgentTriggerAccessibleToActor>[1],
        row: { id: string; agentId?: string | null }) =>
        row.agentId ? isAgentTriggerAccessibleToActor(prisma, actor, { id: row.id, agentId: row.agentId })
          : Promise.resolve(false),
    }
    registerAgentPageTabRoutes(app, reads)
    registerAgentSkillRoutes(app, reads)
    registerAgentSpecialistRoutes(app, reads)
    registerTriggerReadRoutes(app, reads)
    registerEmailTriggerSetupRoutes(app, reads)
  })
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  await prisma.agentBinding.create({ data: { agentId: h.ids.agentShared, channelId: h.ids.channel } })
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.other } })
  await prisma.teamMember.createMany({ data: ['owner', 'admin'].map(person => ({
    teamId: h.ids.team, userId: h.ids.users[person as 'owner' | 'admin'],
  })) })
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: h.ids.organizationId,
    teamId: h.ids.team, provider: 'email', externalAccountId: h.ids.mailboxShared,
    mailboxConnectionId: h.ids.mailboxShared, label: 'Support email', address: 'support@example.test',
    status: 'read_only' } })
  await prisma.commsEndpointGrant.createMany({ data: ['owner', 'admin'].map(person => ({
    endpointId: endpoint.id, userId: h.ids.users[person as 'owner' | 'admin'],
    role: 'manager', grantedByUserId: h.ids.users.admin,
  })) })
  await prisma.commsEndpointAgentAccess.create({ data: { endpointId: endpoint.id, agentId: h.ids.agentShared,
    organizationId: h.ids.organizationId, grantedByUserId: h.ids.users.admin, mode: 'draft' } })
  const thread = await prisma.thread.create({ data: { channelId: h.ids.channel } })
  await prisma.agentTrigger.create({ data: { agentId: h.ids.agentShared, targetChannelId: h.ids.channel,
    targetThreadId: thread.id, type: 'scheduled', config: { cron: '0 9 * * 1-5' },
    nextRunAt: new Date('2099-01-01T09:00:00Z') } })

  for (const person of ['owner', 'admin', 'member', 'other'] as const) {
    h.as(person)
    for (const agentId of [h.ids.agentShared, h.ids.agentPrivate]) {
      const base = `/api/agents/${agentId}`
      const get = (path: string) => h.app.inject({ url: base + path })
      const skills = await get('/page/skills?limit=20')
      const policy = await get('/skills')
      const readable = agentId === h.ids.agentShared || person === 'member'
      assert.equal(policy.statusCode, readable ? 200 : 404, `${person}: expected Skills access: ${policy.body}`)
      assert.equal(skills.statusCode, policy.statusCode, `${person}: skills access`)
      if (skills.statusCode === 200) {
        const catalogue = await get('/skills/catalogue?limit=20'), categories = await get('/skills/categories?limit=50')
        assert.deepEqual(skills.json().data.policy, policy.json().data)
        assert.deepEqual(skills.json().data.catalogue, { data: catalogue.json().data, meta: catalogue.json().meta })
        assert.deepEqual(skills.json().data.categories, categories.json().data
          .sort((a: { position: number; name: string }, b: { position: number; name: string }) =>
            a.position - b.position || a.name.localeCompare(b.name)))
      }
      await drain()
      sql.length = 0
      triggerReadCount = 0
      accountChoiceCount = 0
      const triggers = await get('/page/triggers?limit=20')
      await drain()
      const compositeSql = sql.length
      sql.length = 0
      assert.equal(accountChoiceCount, 0, 'unopened mailbox choices are not read')
      const compositeTriggerReads = triggerReadCount
      triggerReadCount = 0
      const live = await get('/triggers?state=live')
      const expectedTriggers = !readable ? 404 : person === 'owner' || person === 'admin' ? 200 : 403
      assert.equal(live.statusCode, expectedTriggers, `${person}: expected trigger access: ${live.body}`)
      assert.equal(triggers.statusCode, live.statusCode, `${person}: trigger access`)
      if (triggers.statusCode === 200) {
        const activity = await get('/triggers/activity?state=live'), done = await get('/triggers/done?limit=20')
        assert.equal(triggerReadCount, compositeTriggerReads + 1,
          'the composite reuses live IDs instead of reading them again for activity')
        assert.deepEqual(triggers.json().data.triggers, live.json().data)
        assert.deepEqual(triggers.json().data.activity, activity.json().data)
        assert.deepEqual(triggers.json().data.done, { data: done.json().data, meta: done.json().meta })
        if (person === 'owner' || person === 'admin') {
          const sources = await get('/trigger-sources')
          assert.equal(sources.statusCode, 200, sources.body)
          if (agentId === h.ids.agentShared) assert.equal(sources.json().data.length, 1)
          assert.deepEqual(triggers.json().data.sources, sources.json().data)
          await drain()
          assert.ok(compositeSql < sql.length, `${person}: ${compositeSql} composite vs ${sql.length} separate SQL queries`)
          console.log(`${person} trigger tab SQL: ${sql.length} separate -> ${compositeSql} composite; local UOA calls: 0`)
        } else assert.deepEqual(triggers.json().data.sources, [])
      }
      const team = await get('/page/sub-agents'), separate = await get('/specialists')
      assert.equal(separate.statusCode, readable ? 200 : 404, `${person}: expected team access: ${separate.body}`)
      assert.equal(team.statusCode, separate.statusCode, `${person}: specialist access`)
      if (team.statusCode === 200) assert.deepEqual(team.json().data, separate.json().data)
    }
  }
  h.as('member')
  await prisma.agent.update({ where: { id: h.ids.agentShared }, data: { executionMode: 'external_mcp' } })
  categoryReadCount = 0
  const unsupported = await h.app.inject({ url: `/api/agents/${h.ids.agentShared}/page/skills` })
  assert.equal(unsupported.statusCode, 200, unsupported.body)
  assert.equal(unsupported.json().data.policy.supported, false)
  assert.equal(unsupported.json().data.catalogue, undefined)
  assert.equal(unsupported.json().data.categories, undefined)
  assert.equal(categoryReadCount, 0, 'unsupported Skills does not read unopened category choices')
})
