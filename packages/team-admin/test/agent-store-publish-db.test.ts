import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureAgentDocsSpace } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import type { AgentStoreDraftBody } from '@nessie/schemas'

import {
  AgentStoreError,
  buildPublishInventory,
  createDraftVersion,
  getAgentStorePublication,
  listPublishableAgents,
} from '../src/index.js'
import {
  agentStoreTestDeps,
  dbTest,
  withPublisher,
  type PublisherSeed,
} from './agent-store-db-fixture.js'

/**
 * Publishing (docs/plans/2026-10-05-agent-store/05-delivery.md, rows 5–8):
 * who may publish and to whom, what an agent's inventory offers, and a draft
 * that refuses — never drops — a tick the inventory would not offer.
 */

const refused = (code: string, check?: (details: Record<string, unknown>) => boolean) => (error: unknown) =>
  error instanceof AgentStoreError && error.code === code
  && (check === undefined || check((error.details ?? {}) as Record<string, unknown>))

/** The steward's Documents home with four pages: two that travel, one learned privately, one file. */
const seedDocuments = async (prisma: PrismaClient, seed: PublisherSeed, files: ReturnType<typeof agentStoreTestDeps>['deps']['files']) => {
  const provider = createNativeKnowledgeProvider(prisma)
  const home = await ensureAgentDocsSpace(prisma, {
    agentId: seed.agents.steward.id, agentName: 'Steward', organizationId: seed.organization.id, projectId: seed.project.id,
  })
  const base = {
    authorId: seed.owner.id, authorType: 'user' as const, createdBy: seed.owner.id, organizationId: seed.organization.id,
    projectId: seed.project.id, spaceId: home.spaceId,
  }
  const page = async (title: string, input: Record<string, unknown>) => {
    const created = await provider.createPage({ ...base, title, ...input })
    await provider.publishPage({ actorUserId: seed.owner.id, organizationId: seed.organization.id, pageId: created.id })
    return created
  }
  const pdf = await files.store({
    attribution: attributionFromActorContext(seed.actor(seed.owner.id, 'member', seed.teamA.id)),
    body: Object.assign(Readable.from([Buffer.from('%PDF-1.4 refunds')]), { truncated: false }),
    filename: 'policy.pdf',
    mime: 'application/pdf',
    organizationId: seed.organization.id,
    scope: { projectId: seed.project.id, spaceId: home.spaceId },
    uploaderId: seed.owner.id,
  })
  return {
    facts: await page('Refund facts', { body: 'Acme pays net 60.', documentRole: 'knowledge' }),
    file: await page('Refund policy', { attachmentId: pdf.attachment.id, documentRole: 'procedure', kind: 'file' }),
    privately: await page('Learned in a DM', {
      basisScopes: [{ scopeId: seed.room.id, scopeType: 'channel' }], body: 'From a private chat.', documentRole: 'procedure',
    }),
    procedure: await page('Refund steps', { body: 'Check the order, then refund.', documentRole: 'procedure' }),
  }
}

const thought = (prisma: PrismaClient, seed: PublisherSeed, input: {
  audience?: { id: string; type: 'channel' | 'team' }
  kind: string
  metadata?: Record<string, unknown>
  ownerId?: string
  text: string
}) => prisma.thought.create({
  data: {
    audienceId: input.audience?.id ?? seed.teamA.id,
    audienceType: input.audience?.type ?? 'team',
    content: input.text,
    contentHash: randomUUID(),
    metadata: { kind: input.kind, memory_origin: 'post_run_consolidation', ...input.metadata },
    organizationId: seed.organization.id,
    ownerId: input.ownerId ?? seed.agents.steward.id,
    ownerType: 'agent',
    teamId: seed.teamA.id,
  },
})

/** Memories of every kind this agent and another learned, a lesson filed twice, and one the publisher may not read. */
const seedMemories = async (prisma: PrismaClient, seed: PublisherSeed) => {
  const lesson = { source_message_ids: [randomUUID()], source_run_id: randomUUID() }
  return {
    fact: await thought(prisma, seed, { kind: 'knowledge', text: 'Acme pays net 60.' }),
    hidden: await thought(prisma, seed, { kind: 'procedure', text: 'Escalate on the second refusal.' }),
    otherAgents: await thought(prisma, seed, { kind: 'procedure', ownerId: seed.agents.private.id, text: 'Not the steward’s.' }),
    preference: await thought(prisma, seed, { kind: 'preference', text: 'Prefers short answers.' }),
    procedure: await thought(prisma, seed, { kind: 'procedure', text: 'Refund within 14 days.' }),
    roomCopy: await thought(prisma, seed, {
      audience: { id: seed.room.id, type: 'channel' }, kind: 'example', metadata: lesson, text: 'Refunded Acme in full.',
    }),
    teamCopy: await thought(prisma, seed, {
      kind: 'example', metadata: { ...lesson, team_shared: 'obscured' }, text: 'Refunded a customer in full.',
    }),
  }
}

/**
 * The team's active checklist and an archived one. A person's own checklist
 * cannot exist on an ordinary agent at all — the database keeps a principal
 * to the built-in agents (`assert_agent_todo_principal_scope`) — so an archived
 * checklist stands for "not one that travels".
 */
const seedChecklistsAndSchedules = async (prisma: PrismaClient, seed: PublisherSeed) => {
  const steps = [{ instructions: 'Find it.', key: 'find', title: 'Find the order' }]
  const template = (status: 'active' | 'archived') => prisma.agentTodoTemplate.create({
    data: {
      agentId: seed.agents.steward.id, authorType: 'user', name: status === 'active' ? 'Refund run' : 'Old run',
      organizationId: seed.organization.id, status, steps, teamId: seed.teamA.id,
    },
  })
  const trigger = (type: 'scheduled' | 'webhook', config: Record<string, unknown>) => prisma.agentTrigger.create({
    data: { agentId: seed.agents.steward.id, config, name: `${type} one`, type },
  })
  return {
    archived: await template('archived'),
    schedule: await trigger('scheduled', { cron: '0 9 * * 1', prompt: 'Review open refunds.' }),
    team: await template('active'),
    webhook: await trigger('webhook', { prompt: 'On a webhook.' }),
  }
}

const draftBody = (selection: Partial<AgentStoreDraftBody['selection']> = {}, overrides: Partial<AgentStoreDraftBody> = {}) => ({
  audience: 'team',
  listing: { category: 'support', changeNote: null, description: 'Answers refunds.', name: 'Refund Desk', role: 'Support',
    summary: 'Handles refunds.' },
  selection: { checklistIds: [], documentIds: [], memoryIds: [], picture: false, pictureAffirmed: false, scheduleIds: [], ...selection },
  showPublisher: false,
  ...overrides,
}) as AgentStoreDraftBody

dbTest('publishing takes edit authority and the Documents read; each agent that cannot be published says why', async () => {
  await withPublisher('publish-authority', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const asAdmin = seed.actor(seed.admin.id, 'admin', seed.teamA.id)
      const asColleague = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
      const mine = await getAgentStorePublication(prisma, deps, asOwner, seed.agents.steward.id)
      assert.equal(mine.publishable, true)
      assert.deepEqual(mine.audiences, ['team', 'organization'], 'a member is not offered Public')
      assert.deepEqual((await getAgentStorePublication(prisma, deps, asAdmin, seed.agents.steward.id)).audiences,
        ['team', 'organization', 'global'], 'an organisation admin is')
      const colleague = await getAgentStorePublication(prisma, deps, asColleague, seed.agents.steward.id)
      assert.deepEqual([colleague.publishable, colleague.notPublishableReason], [false, 'not_yours_to_edit'],
        'a member who sees the agent but may not edit it')
      await assert.rejects(buildPublishInventory(prisma, deps, asColleague, seed.agents.steward.id),
        refused('AGENT_STORE_NOT_PUBLISHABLE', (details) => details['reason'] === 'not_yours_to_edit'))
      const unreadable = agentStoreTestDeps(prisma, { canReadAgentDocumentsHome: async () => false })
      assert.equal((await getAgentStorePublication(prisma, unreadable.deps, asOwner, seed.agents.steward.id)).publishable, false,
        'reading the agent is not enough to carry it out')
      await unreadable.cleanup()

      assert.equal((await getAgentStorePublication(prisma, deps, asOwner, seed.agents.private.id)).publishable, true,
        'a private agent is its owner’s to publish')
      await assert.rejects(getAgentStorePublication(prisma, deps, asAdmin, seed.agents.private.id),
        refused('AGENT_NOT_FOUND'), 'and is missing for an organisation admin')
      for (const [agent, reason, asWho] of [
        [seed.agents.builtIn.id, 'built_in', asOwner],
        [seed.agents.helper.id, 'helper', asAdmin],
        [seed.agents.local.id, 'local_model', asOwner],
      ] as const) {
        const publication = await getAgentStorePublication(prisma, deps, asWho, agent)
        assert.deepEqual([publication.publishable, publication.notPublishableReason], [false, reason])
      }
      const picker = await listPublishableAgents(prisma, deps, asOwner)
      const rowOf = (id: string) => picker.agents.find((row) => row.agentId === id)
      assert.equal(rowOf(seed.agents.steward.id)?.publishable, true)
      assert.equal(rowOf(seed.agents.local.id)?.notPublishableReason, 'local_model', 'a non-publishable agent stays, with its reason')
      assert.equal(rowOf(seed.agents.builtIn.id)?.notPublishableReason, 'built_in')
      assert.equal(rowOf(seed.agents.helper.id), undefined, 'a helper is left out, as the Agents page leaves it out')
    } finally {
      await cleanup()
    }
  })
})

dbTest('the inventory offers this agent’s lessons and text documents, and counts what stays', async () => {
  await withPublisher('publish-inventory', async (prisma, seed) => {
    const memories = await seedMemories(prisma, seed)
    const { cleanup, deps } = agentStoreTestDeps(prisma, {
      readableMemoryIds: async (_actor, _agentId, ids) => new Set(ids.filter((id) => id !== memories.hidden.id)),
    })
    try {
      const documents = await seedDocuments(prisma, seed, deps.files)
      const lists = await seedChecklistsAndSchedules(prisma, seed)
      const inventory = await buildPublishInventory(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id),
        seed.agents.steward.id)
      assert.deepEqual(new Set(inventory.memories.map((memory) => memory.id)), new Set([memories.procedure.id, memories.teamCopy.id]),
        'procedures and examples it learned, the team copy of a lesson filed twice, nothing another agent learned or the publisher cannot read')
      assert.equal(inventory.staying.memories, 2, 'a fact and a preference stay')
      const documentOf = (id: string) => inventory.documents.find((document) => document.id === id)
      assert.deepEqual([documentOf(documents.procedure.id)?.selectable, documentOf(documents.procedure.id)?.defaultOn], [true, true])
      assert.deepEqual([documentOf(documents.facts.id)?.selectable, documentOf(documents.facts.id)?.defaultOn], [true, false],
        'knowledge is offered unticked')
      assert.equal(documentOf(documents.privately.id)?.refusal, 'private_source')
      assert.equal(documentOf(documents.file.id)?.refusal, 'not_text')
      assert.deepEqual([inventory.staying.privateDocuments, inventory.staying.files], [1, 1])
      assert.deepEqual(inventory.checklists.map((checklist) => checklist.id), [lists.team.id], 'an archived checklist stays')
      const scheduleOf = (id: string) => inventory.schedules.find((schedule) => schedule.id === id)
      assert.deepEqual([scheduleOf(lists.schedule.id)?.selectable, scheduleOf(lists.schedule.id)?.cron], [true, '0 9 * * 1'])
      assert.equal(scheduleOf(lists.webhook.id)?.refusal, 'bound_here')
      assert.equal(inventory.nextVersion, 1)
    } finally {
      await cleanup()
    }
  })
})

dbTest('a draft refuses every tick the inventory would not offer, by name', async () => {
  await withPublisher('publish-collect-refusals', async (prisma, seed) => {
    const memories = await seedMemories(prisma, seed)
    const { cleanup, deps } = agentStoreTestDeps(prisma, {
      readableMemoryIds: async (_actor, _agentId, ids) => new Set(ids.filter((id) => id !== memories.hidden.id)),
    })
    try {
      const documents = await seedDocuments(prisma, seed, deps.files)
      const lists = await seedChecklistsAndSchedules(prisma, seed)
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const invalid = (field: string, id: string) =>
        refused('AGENT_STORE_SELECTION_INVALID', (details) => JSON.stringify(details[field]) === JSON.stringify([id]))
      const cases: Array<[Partial<AgentStoreDraftBody['selection']>, string, string]> = [
        [{ documentIds: [documents.privately.id] }, 'documents', documents.privately.id],
        [{ documentIds: [documents.file.id] }, 'documents', documents.file.id],
        [{ memoryIds: [memories.otherAgents.id] }, 'memories', memories.otherAgents.id],
        [{ memoryIds: [memories.hidden.id] }, 'memories', memories.hidden.id],
        [{ checklistIds: [lists.archived.id] }, 'checklists', lists.archived.id],
        [{ scheduleIds: [lists.webhook.id] }, 'schedules', lists.webhook.id],
      ]
      for (const [selection, field, id] of cases) {
        await assert.rejects(createDraftVersion(prisma, deps, asOwner, seed.agents.steward.id, draftBody(selection)),
          invalid(field, id), `${field}: ${id}`)
      }
      assert.equal(await prisma.agentListingVersion.count({ where: { listing: { sourceAgentId: seed.agents.steward.id } } }), 0,
        'a refused draft writes nothing')
      await assert.rejects(createDraftVersion(prisma, deps, asOwner, seed.agents.steward.id, draftBody({}, { audience: 'global' })),
        refused('AGENT_STORE_AUDIENCE_NOT_ALLOWED'), 'a member’s Public draft is refused in the service')
      await assert.rejects(createDraftVersion(prisma, deps, asOwner, seed.agents.steward.id, draftBody({ picture: true })),
        refused('AGENT_STORE_PICTURE_NOT_AFFIRMED'))
    } finally {
      await cleanup()
    }
  })
})

dbTest('a draft copies the ticked pieces with their originals, checks the listing words and asks the worker', async () => {
  await withPublisher('publish-collect', async (prisma, seed) => {
    const memories = await seedMemories(prisma, seed)
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const documents = await seedDocuments(prisma, seed, deps.files)
      const lists = await seedChecklistsAndSchedules(prisma, seed)
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const draft = await createDraftVersion(prisma, deps, asOwner, seed.agents.steward.id, draftBody({
        checklistIds: [lists.team.id], documentIds: [documents.procedure.id], memoryIds: [memories.procedure.id],
        scheduleIds: [lists.schedule.id],
      }))
      const items = await prisma.agentListingItem.findMany({ orderBy: { position: 'asc' }, where: { versionId: draft.versionId } })
      assert.deepEqual(items.map((item) => [item.kind, item.state]), [
        ['listing', 'checking'], ['identity', 'pending'], ['working_rules', 'pending'], ['document', 'pending'],
        ['memory', 'pending'], ['checklist', 'pending'], ['schedule', 'pending'],
      ])
      assert.equal(items[0]?.sourceText, null, 'the listing words are checked, never rewritten')
      assert.ok(items[0]?.preparedDigest, 'and carry their digest')
      assert.deepEqual(items.slice(1).map((item) => [item.preparedText, item.preparedDigest]), items.slice(1).map(() => ['', '']))
      assert.match(items[3]?.sourceText ?? '', /^# .+\n\nCheck the order, then refund\.$/)
      assert.match(items[5]?.sourceText ?? '', /^# Refund run\n/)
      assert.deepEqual(items[6]?.structure, { cron: '0 9 * * 1', timezone: null, type: 'scheduled' })
      const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: draft.versionId } })
      assert.equal(version.status, 'preparing')
      assert.deepEqual(version.counts, { checklists: 1, documents: 1, examples: 0, lessons: 0, procedures: 1, schedules: 1 })
      const jobs = await prisma.queueJob.findMany({
        where: { payload: { equals: draft.versionId, path: ['versionId'] }, topic: 'agent_store.prepare' },
      })
      assert.equal(jobs.length, 1, 'the prepare job is enqueued with the draft')
      assert.deepEqual(jobs[0]?.payload, {
        organizationId: seed.organization.id, teamId: seed.teamA.id, versionId: draft.versionId,
      }, 'no UOA identity on a local session, and nothing else')
      await assert.rejects(createDraftVersion(prisma, deps, asOwner, seed.agents.steward.id, draftBody()),
        refused('AGENT_STORE_VERSION_OPEN'), 'one open version per listing')
    } finally {
      await cleanup()
    }
  })
})
