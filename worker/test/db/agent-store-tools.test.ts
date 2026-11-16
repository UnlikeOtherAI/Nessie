import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import { executeBuiltinTool } from '../../src/run/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { buildContext, type Seed } from './agent-handoff-fixture.js'
import { deleteThreadQueueJobs } from './support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * The Agent Store tools through the real tool dispatch against a migrated
 * database: search, read, hire just for the person and for the whole team,
 * and the refusals — an unattended turn, and a listing the person may not
 * see, which every tool answers as missing (docs/standards/agent-store.md →
 * "Agent tools").
 */

type StoreSeed = Seed & { hiddenSlug: string; slug: string; word: string }

const CONFIG = {
  apps: [],
  avatarBackgroundColor: null,
  effort: 'medium',
  grants: ['mailbox'],
  model: { displayName: 'deepseek-v4-flash', model: 'deepseek-v4-flash', provider: 'deepseek', tier: 'medium' },
  todosEnabled: false,
  tools: [],
  voiceName: null,
  worksWithTeam: false,
}
const COUNTS = { checklists: 1, documents: 1, examples: 0, lessons: 0, procedures: 0, schedules: 1 }

const publish = async (prisma: PrismaClient, input: {
  audience: 'organization' | 'team'; name: string; organizationId: string; teamId: string; userId: string
}): Promise<string> => {
  // The store's own slug shape (`agent-` and twelve base-32 characters): a longer
  // opaque run would be masked as a possible secret in tool output.
  const slug = `agent-${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const listing = await prisma.agentListing.create({
    data: {
      audience: null, category: 'support', createdByUserId: input.userId, description: 'Answers refund questions.',
      name: input.name, organizationId: input.organizationId, role: 'Support agent', slug, status: 'draft',
      summary: 'Handles refunds.', teamId: input.teamId,
    },
  })
  const version = await prisma.agentListingVersion.create({
    data: {
      audience: input.audience, category: 'support', config: CONFIG as Prisma.InputJsonValue,
      counts: COUNTS as Prisma.InputJsonValue, createdByUserId: input.userId, description: 'Answers refund questions.',
      listingId: listing.id, name: input.name, number: 1, publishedAt: new Date(), role: 'Support agent',
      status: 'published', summary: 'Handles refunds.',
    },
  })
  const items: Array<{ kind: string; text: string; title: string; structure?: Prisma.InputJsonValue }> = [
    { kind: 'listing', text: `# ${input.name}\nSupport agent\n\nHandles refunds.`, title: input.name },
    { kind: 'identity', text: 'You answer refund questions.', title: 'AGENTS.md' },
    { kind: 'working_rules', text: 'Be brief and kind.', title: 'personality.md' },
    { kind: 'document', text: '# Steps\nRefund it.', title: 'Refund steps' },
    { kind: 'checklist', text: '# Refund run\n\n## Find the order\nLook it up.', title: 'Refund run' },
    { kind: 'schedule', structure: { cron: '0 9 * * 1', timezone: null, type: 'scheduled' },
      text: '# Monday review\nReview open refunds.', title: 'Monday review' },
  ]
  for (const [position, item] of items.entries()) {
    await prisma.agentListingItem.create({
      data: {
        documentRole: item.kind === 'document' ? 'procedure' : null, findings: [], included: true, kind: item.kind,
        position, preparedDigest: randomUUID(), preparedText: item.text, sourceRef: Prisma.DbNull, state: 'checked',
        ...(item.structure ? { structure: item.structure } : {}), title: item.title, versionId: version.id,
      },
    })
  }
  await prisma.agentListing.update({
    data: { audience: input.audience, publishedVersionId: version.id, status: 'listed' }, where: { id: listing.id },
  })
  return slug
}

const seed = async (prisma: PrismaClient): Promise<StoreSeed> => {
  const suffix = randomUUID()
  const word = `qz${suffix.slice(0, 8)}`
  const organization = await prisma.organization.create({ data: { name: `store-tools-${suffix}` } })
  const [owner, member] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Owner', email: `store-owner-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Member', email: `store-member-${suffix}@example.test` } }),
  ])
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, role: 'member', userId: owner.id },
    { organizationId: organization.id, role: 'member', userId: member.id },
  ] })
  const project = await prisma.project.create({ data: { name: `store-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `store-team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const otherProject = await prisma.project.create({ data: { name: `store-other-${suffix}`, organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: `store-other-team-${suffix}`, projectId: otherProject.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  await prisma.teamMember.createMany({ data: [
    { role: 'member', teamId: team.id, userId: owner.id },
    { role: 'member', teamId: team.id, userId: member.id },
  ] })
  const channel = await prisma.channel.create({
    data: {
      label: 'pa', members: { create: [{ userId: owner.id }] }, organizationId: organization.id,
      projectId: project.id, slug: `store-pa-${suffix}`, teamId: team.id, visibility: 'private',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  // The running agent's row; the context below runs it as the Personal Assistant's face,
  // since the dispatch reads the kind from the context, not from this row.
  const agent = await prisma.agent.create({
    data: { agentKind: 'shared', name: `Assistant ${suffix}`, organizationId: organization.id,
      role: 'assistant', teamId: team.id },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  const slug = await publish(prisma, {
    audience: 'organization', name: `${word} Refund Desk`, organizationId: organization.id, teamId: otherTeam.id,
    userId: member.id,
  })
  // A team listing of the other team: never visible to somebody standing in this one.
  const hiddenSlug = await publish(prisma, {
    audience: 'team', name: `${word} Hidden Desk`, organizationId: organization.id, teamId: otherTeam.id,
    userId: member.id,
  })
  return {
    agentId: agent.id, channelId: channel.id, hiddenSlug, memberId: member.id, organizationId: organization.id,
    ownerId: owner.id, projectId: project.id, runId: run.id, slug, teamId: team.id, threadId: thread.id, word,
  }
}

const cleanup = async (prisma: PrismaClient, store: StoreSeed): Promise<void> => {
  for (const thread of await prisma.thread.findMany({
    select: { id: true }, where: { channel: { organizationId: store.organizationId } },
  })) await deleteThreadQueueJobs(prisma, thread.id)
  // A hire indexes the new agent's documents; those jobs are this suite's too.
  await prisma.queueJob.deleteMany({ where: { payload: { equals: store.organizationId, path: ['organizationId'] } } })
  await prisma.agentListingInstall.deleteMany({ where: { organizationId: store.organizationId } })
  await prisma.organization.deleteMany({ where: { id: store.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [store.memberId, store.ownerId] } } })
}

const paContext = (prisma: PrismaClient, store: StoreSeed, options: { interactive?: boolean } = {}) => {
  const context = buildContext(prisma, store, options)
  return {
    ...context,
    agentKind: 'personal_assistant',
    channel: { ...context.channel, owningTeamId: store.teamId },
  } as BuiltinToolRuntimeContext
}

const agentIdOf = (output: string): string => {
  const id = /\(\/admin\/agents\/([0-9a-f-]{36})\)/.exec(output)?.[1]
  assert.ok(id, `the result links the hired agent: ${output}`)
  return id
}

dbTest('the Agent Store tools search, read and hire as the live person, and refuse what they may not', async () => {
  const prisma = new PrismaClient()
  const store = await seed(prisma)
  try {
    const context = paContext(prisma, store)

    const search = await executeBuiltinTool('agent_store_search', { query: store.word }, context)
    assert.equal(search.success, true, search.output)
    assert.match(search.output, new RegExp(`\\(/admin/agent-store/${store.slug}\\)`))
    assert.match(search.output, /shared in this organisation, checked automatically/)
    assert.match(search.output, /works here already: no/)
    assert.match(search.output, /not proof that nothing fits/)
    assert.doesNotMatch(search.output, new RegExp(store.hiddenSlug), 'another team’s listing is not found')
    assert.deepEqual(context.consumedSources!.list(), [{ scopeId: store.ownerId, scopeType: 'user' }])

    // The store's search is fuzzy, so an unrelated phrase is asserted not to find this listing.
    const empty = await executeBuiltinTool('agent_store_search', { query: 'submarine hull welding inspector' }, context)
    assert.equal(empty.success, true, empty.output)
    assert.doesNotMatch(empty.output, new RegExp(store.slug))
    assert.match(empty.output, /not proof that nothing fits/)

    const read = await executeBuiltinTool('agent_store_read', { slug: store.slug }, context)
    assert.equal(read.success, true, read.output)
    assert.match(read.output, /Description: Answers refund questions\./)
    assert.match(read.output, /Documents: Refund steps \(procedure\)/)
    assert.match(read.output, /Access it will still need after hiring: mailbox/)
    assert.match(read.output, /Schedules: 1, arriving switched off/)
    assert.match(read.output, /You may hire it here/)
    const identityItem = await prisma.agentListingItem.findFirstOrThrow({
      select: { id: true }, where: { kind: 'identity', version: { listing: { slug: store.slug } } },
    })
    const itemRead = await executeBuiltinTool('agent_store_read', { itemId: identityItem.id, slug: store.slug }, context)
    assert.match(itemRead.output, /You answer refund questions\./)

    for (const [tool, args] of [
      ['agent_store_read', { slug: store.hiddenSlug }],
      ['agent_store_hire', { slug: store.hiddenSlug, worksFor: 'me' }],
    ] as const) {
      const hidden = await executeBuiltinTool(tool, { ...args }, context)
      assert.equal(hidden.success, false, `${tool} answers an invisible listing as missing`)
      assert.match(hidden.output, /Listing not found/)
    }

    const mine = await executeBuiltinTool('agent_store_hire', { slug: store.slug, worksFor: 'me' }, context)
    assert.equal(mine.success, true, mine.output)
    assert.match(mine.output, /works just for you/)
    assert.match(mine.output, /Lives in: its private home/)
    assert.match(mine.output, /1 schedule\(s\) — switched off/)
    assert.doesNotMatch(mine.output, /ownerUserId|agentId=/)
    const privateAgent = await prisma.agent.findUniqueOrThrow({
      select: { modelTier: true, name: true, ownerUserId: true, teamId: true, visibility: true },
      where: { id: agentIdOf(mine.output) },
    })
    assert.deepEqual(privateAgent, {
      modelTier: 'medium', name: `${store.word} Refund Desk`, ownerUserId: store.ownerId, teamId: store.teamId,
      visibility: 'private',
    })
    const paused = await prisma.agentTrigger.findMany({
      select: { enabled: true }, where: { agentId: agentIdOf(mine.output) },
    })
    assert.deepEqual(paused, [{ enabled: false }], 'its schedule arrived switched off')

    const team = await executeBuiltinTool('agent_store_hire', {
      include: { schedules: false }, name: 'Refunds', slug: store.slug, worksFor: 'team',
    }, context)
    assert.equal(team.success, true, team.output)
    assert.match(team.output, /works for the whole team/)
    assert.match(team.output, /Lives in: nowhere yet/)
    const teamAgent = await prisma.agent.findUniqueOrThrow({
      select: { name: true, visibility: true }, where: { id: agentIdOf(team.output) },
    })
    assert.deepEqual(teamAgent, { name: 'Refunds', visibility: 'team' })
    assert.equal(await prisma.agentListingInstall.count({ where: { organizationId: store.organizationId } }), 2)

    const after = await executeBuiltinTool('agent_store_search', { query: store.word }, context)
    assert.match(after.output, /works here already: yes/)

    const unattended = await executeBuiltinTool('agent_store_hire', { slug: store.slug, worksFor: 'me' },
      paContext(prisma, store, { interactive: false }))
    assert.equal(unattended.success, false)
    assert.match(unattended.output, /live turn/)
    assert.equal(await prisma.agentListingInstall.count({ where: { organizationId: store.organizationId } }), 2)
  } finally {
    await cleanup(prisma, store)
    await prisma.$disconnect()
  }
})
