import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import type { Prisma, PrismaClient } from '@prisma/client'
import { attributionFromActorContext, BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { privateAgentHomeKey, type AgentInstallBody } from '@nessie/schemas'

import {
  AgentStoreError,
  buildInstallPlan,
  installAgentListing,
  withdrawListing,
} from '../src/index.js'
import { readAgentStoreOrigin } from '../src/agent-store/publish/origin.js'
import {
  agentStoreTestDeps,
  createPreparedItem,
  createPublishedListing,
  dbTest,
  snapshotConfig,
  startLedgerStub,
  withPublisher,
  type PublisherSeed,
} from './agent-store-db-fixture.js'

/**
 * Adding an agent from a listing (docs/plans/2026-10-05-agent-store/
 * 05-delivery.md, rows 18, 19 and 21): the installer's agent on the
 * installer's choices, starting with nothing the listing did not carry.
 */

const ON_BY_DEFAULT = BUILTIN_TOOL_DEFINITIONS.find((tool) => !tool.requiresExplicitGrant && !tool.projectDelegatedOnly)
const BY_GRANT_ONLY = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.requiresExplicitGrant)
const MODEL = { model: 'deepseek-v4-flash', provider: 'deepseek' }

const refused = (code: string) => (error: unknown) => error instanceof AgentStoreError && error.code === code

/** A public listing carrying a document in a folder, a checklist, a schedule, a memory and a picture. */
const seedListing = async (prisma: PrismaClient, seed: PublisherSeed, deps: ReturnType<typeof agentStoreTestDeps>['deps']) => {
  const published = await createPublishedListing(prisma, {
    audience: 'global', createdByUserId: seed.owner.id, organizationId: seed.organization.id,
    sourceAgentId: seed.agents.steward.id, teamId: seed.teamA.id,
  })
  const versionId = published.version.id
  await prisma.agentListingVersion.update({
    data: {
      config: snapshotConfig({
        grants: ['mailbox'],
        tools: [{ id: ON_BY_DEFAULT?.id ?? 'missing', name: 'On by default' }],
      }),
    },
    where: { id: versionId },
  })
  await createPreparedItem(prisma, { documentRole: 'procedure', kind: 'document', position: 3, text: '# Steps\nRefund it.',
    title: 'Refund steps', versionId })
  await prisma.agentListingItem.updateMany({ data: { folder: 'Refunds/Steps' }, where: { kind: 'document', versionId } })
  await createPreparedItem(prisma, { kind: 'checklist', position: 4, text: '# Refund run\n\n## Find the order\nLook it up.',
    title: 'Refund run', versionId })
  await createPreparedItem(prisma, { kind: 'schedule', position: 5, structure: { cron: '0 9 * * 1', timezone: null, type: 'scheduled' },
    text: '# Monday review\nReview open refunds.', title: 'Monday review', versionId })
  await createPreparedItem(prisma, { kind: 'memory', position: 6, text: 'Refund within 14 days.', versionId })
  const picture = await deps.files.store({
    attribution: attributionFromActorContext(seed.actor(seed.owner.id, 'member', seed.teamA.id)),
    body: Object.assign(Readable.from([Buffer.from('not really a png')]), { truncated: false }),
    filename: 'face.png',
    mime: 'image/png',
    organizationId: seed.organization.id,
    uploaderId: seed.owner.id,
  })
  await prisma.agentListing.update({ data: { avatarAttachmentId: picture.attachment.id }, where: { id: published.listing.id } })
  return { ...published, pictureId: picture.attachment.id }
}

const installBody = (overrides: Partial<AgentInstallBody> = {}): AgentInstallBody => ({
  apps: [],
  include: { checklists: true, documents: true, learned: true, schedules: true },
  modelSubscriptionId: null,
  modelTier: 'medium',
  name: 'My Refund Desk',
  tools: ON_BY_DEFAULT ? [ON_BY_DEFAULT.id] : [],
  visibility: 'team',
  ...overrides,
})

const removeInstallJobs = (prisma: PrismaClient, seed: PublisherSeed) => prisma.queueJob.deleteMany({
  where: {
    OR: [seed.organization.id, seed.otherOrganization.id].map((organizationId) => ({
      payload: { equals: organizationId, path: ['organizationId'] },
    })),
  },
})

dbTest('an added agent is the installer’s, on their choices, with what the listing carried and nothing else', async () => {
  const ledger = await startLedgerStub([MODEL])
  try {
    await withPublisher('install', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      try {
        const { listing, pictureId } = await seedListing(prisma, seed, deps)
        const storageProject = await prisma.project.create({ data: {
          name: 'Destination storage root', organizationId: seed.otherOrganization.id, channelRoot: true,
        } })
        assert.equal(storageProject.teamId, null, 'the storage envelope does not supply the agent audience')
        const asStranger = seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
        const plan = await buildInstallPlan(prisma, deps, asStranger, listing.slug)
        assert.equal(plan.modelTier, 'medium', 'the listing tier, offered to this team')
        assert.deepEqual(plan.grants, ['mailbox'])

        const choiceRefused = (code: string) => (error: unknown) =>
          error instanceof Error && (error as Error & { code?: string }).code === code
        const named = { ...MODEL, modelTier: undefined }
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug, installBody(named)),
          choiceRefused('AGENT_MODEL_TIER_REQUIRED'), 'an organisation-paid model is chosen by tier only')
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug, installBody(MODEL)),
          choiceRefused('AGENT_MODEL_SELECTION_CONFLICT'), 'a tier and a model together')
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug,
          installBody({ modelTier: undefined })), choiceRefused('AGENT_MODEL_SELECTION_CONFLICT'), 'neither form')
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug, installBody({ modelTier: 'max' })),
          choiceRefused('AGENT_MODEL_TIER_UNAVAILABLE'), 'a tier this team is not offered')
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug, installBody({ tools: ['web_search_x'] })),
          refused('AGENT_STORE_INSTALL_CHOICE_INVALID'), 'a tool the listing did not offer')
        await assert.rejects(installAgentListing(prisma, deps, asStranger, listing.slug, installBody({ apps: ['github'] })),
          refused('AGENT_STORE_INSTALL_CHOICE_INVALID'), 'an app not connected here')

        const installed = await installAgentListing(prisma, deps, asStranger, listing.slug, installBody())
        const agent = await prisma.agent.findUniqueOrThrow({ where: { id: installed.agentId } })
        assert.deepEqual([agent.ownerUserId, agent.organizationId, agent.teamId, agent.provider, agent.model,
          agent.modelTier, agent.parentAgentId],
        [seed.stranger.id, seed.otherOrganization.id, seed.otherTeam.id, null, null, 'medium', null])
        assert.ok(agent.avatarAttachmentId && agent.avatarAttachmentId !== pictureId, 'the picture is copied, not shared')
        const copy = await prisma.attachment.findUniqueOrThrow({ where: { id: agent.avatarAttachmentId ?? '' } })
        assert.equal(copy.organizationId, seed.otherOrganization.id)
        assert.equal(copy.filename, 'agent-picture', 'no original attachment filename travels')
        const core = await prisma.knowledgePage.findMany({
          where: { space: { ownerAgentId: agent.id }, documentRole: { in: ['identity', 'working_rules'] } },
          select: { id: true, teamId: true, publishedVersion: { select: { origin: true, trust: true,
            attachmentId: true } } },
        })
        assert.equal(core.length, 2)
        const documentHome = await prisma.knowledgeSpace.findFirstOrThrow({ where: { ownerAgentId: agent.id } })
        assert.equal(documentHome.projectId, storageProject.id)
        assert.equal(documentHome.teamId, seed.otherTeam.id, 'the home inherits the agent team, not the storage project')
        assert.ok(core.every((page) => page.teamId === seed.otherTeam.id), 'core downloads retain the selected team')
        assert.ok(core.every((page) => page.publishedVersion?.origin === 'import'
          && page.publishedVersion.trust === 'unverified_import'), 'canonical instructions carry import provenance')
        for (const page of core) {
          const file = await prisma.attachment.findUniqueOrThrow({
            where: { id: page.publishedVersion?.attachmentId ?? '' },
          })
          assert.equal(file.knowledgePageId, page.id, 'canonical file downloads authorize through their own document')
        }

        const triggers = await prisma.agentTrigger.findMany({ where: { agentId: agent.id } })
        assert.deepEqual(triggers.map((trigger) => [trigger.type, trigger.status, trigger.enabled]), [['scheduled', 'paused', false]],
          'its schedule arrives switched off')
        const templates = await prisma.agentTodoTemplate.findMany({ where: { agentId: agent.id } })
        assert.deepEqual(templates.map((template) => [template.name, template.status, template.principalUserId]),
          [['Refund run', 'active', null]])
        const pages = await prisma.knowledgePage.findMany({
          include: { publishedVersion: { include: { basisScopes: true, disclosureSources: true } } },
          where: { kind: 'file', space: { ownerAgentId: agent.id }, title: 'Refund steps' },
        })
        assert.equal(pages.length, 1)
        assert.equal(pages[0]?.teamId, seed.otherTeam.id, 'imported documents retain the selected team')
        const documentFile = await prisma.attachment.findUniqueOrThrow({
          where: { id: pages[0]?.publishedVersion?.attachmentId ?? '' },
        })
        assert.equal(documentFile.knowledgePageId, pages[0]?.id,
          'imported file downloads authorize through their own document')
        assert.deepEqual([pages[0]?.status, pages[0]?.documentRole, pages[0]?.publishedVersion?.origin,
          pages[0]?.publishedVersion?.basisScopes.length, pages[0]?.publishedVersion?.disclosureSources.length],
        ['published', 'procedure', 'import', 0, 0])
        const parent = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pages[0]?.parentPageId ?? '' } })
        assert.equal(parent.title, 'Steps', 'in its folder')

        // Nothing it did not carry: no room, no grant, no mailbox, no run — and no way back to the source.
        assert.equal(await prisma.agentBinding.count({ where: { agentId: agent.id } }), 0)
        assert.equal(await prisma.toolGrant.count({ where: { agentId: agent.id } }), 0)
        assert.equal(await prisma.agentMailbox.count({ where: { agentId: agent.id } }), 0)
        assert.equal(await prisma.run.count({ where: { agentId: agent.id } }), 0)
        assert.equal(JSON.stringify(agent).includes(seed.agents.steward.id), false)
        const install = await prisma.agentListingInstall.findUniqueOrThrow({ where: { agentId: agent.id } })
        assert.equal(install.includeLearned, true, 'the installer’s learned-memory choice persists')
        const originAgent = { id: agent.id, organizationId: seed.otherOrganization.id,
          teamId: seed.otherTeam.id, toolPolicy: agent.toolPolicy }
        assert.equal((await readAgentStoreOrigin(prisma, deps, asStranger, originAgent))?.canLoadLearned, true)
        const wrongTeam = { ...asStranger, tenant: { ...asStranger.tenant, teamId: seed.teamA.id } }
        assert.equal((await readAgentStoreOrigin(prisma, deps, wrongTeam, originAgent))?.canLoadLearned, false,
          'the selected team must match the install')
        const otherReader = seed.actor(seed.owner.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
        assert.equal((await readAgentStoreOrigin(prisma, deps, otherReader, originAgent))?.canLoadLearned, false,
          'a reader who did not install it cannot load memories')
        await prisma.agent.update({ data: { ownerUserId: null }, where: { id: agent.id } })
        assert.equal((await readAgentStoreOrigin(prisma, deps, asStranger, originAgent))?.canLoadLearned, false,
          'the original installer must still own the agent')

        assert.deepEqual([install.listingId, install.teamId], [listing.id, seed.otherTeam.id])
        assert.equal((await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })).installCount, 1)
      } finally {
        await removeInstallJobs(prisma, seed)
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})

dbTest('a protected tool is refused, and to-dos are dropped rather than refused for a member', async () => {
  const ledger = await startLedgerStub([MODEL])
  try {
    await withPublisher('install-tools', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      try {
        const { listing, version } = await seedListing(prisma, seed, deps)
        await prisma.agentListingVersion.update({
          data: { config: snapshotConfig({ todosEnabled: true, tools: [{ id: BY_GRANT_ONLY?.id ?? 'missing', name: 'Grant' }] }) },
          where: { id: version.id },
        })
        const asColleague = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
        await assert.rejects(installAgentListing(prisma, deps, asColleague, listing.slug,
          installBody({ tools: [BY_GRANT_ONLY?.id ?? 'missing'] })), refused('AGENT_STORE_INSTALL_CHOICE_INVALID'),
        'a key only a grant may set')
        const installed = await installAgentListing(prisma, deps, asColleague, listing.slug,
          installBody({ include: { checklists: false, documents: false, learned: false, schedules: false }, tools: [],
            visibility: 'private' }))
        const agent = await prisma.agent.findUniqueOrThrow({ where: { id: installed.agentId } })
        assert.deepEqual([agent.visibility, agent.todosEnabled], ['private', false])
        assert.equal(await prisma.agentTodoTemplate.count({ where: { agentId: agent.id } }), 0, 'a group left unticked stays')
      } finally {
        await removeInstallJobs(prisma, seed)
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})

dbTest('two organisations adding one listing get two unrelated agents; withdrawing changes neither', async () => {
  const ledger = await startLedgerStub([MODEL])
  try {
    await withPublisher('install-twice', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      try {
        const { listing } = await seedListing(prisma, seed, deps)
        const here = await installAgentListing(prisma, deps, seed.actor(seed.colleague.id, 'member', seed.teamA.id), listing.slug,
          installBody())
        const there = await installAgentListing(prisma, deps,
          seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id), listing.slug, installBody())
        assert.notEqual(here.agentId, there.agentId)
        const before = await prisma.agent.findMany({ orderBy: { id: 'asc' }, where: { id: { in: [here.agentId, there.agentId] } } })
        assert.deepEqual(new Set(before.map((agent) => agent.organizationId)), new Set([seed.organization.id, seed.otherOrganization.id]))

        await withdrawListing(prisma, deps, seed.actor(seed.owner.id, 'member', seed.teamA.id), listing.slug)
        assert.equal((await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })).status, 'withdrawn')
        const after = await prisma.agent.findMany({ orderBy: { id: 'asc' }, where: { id: { in: [here.agentId, there.agentId] } } })
        assert.deepEqual(after, before, 'agents already added are untouched')
        await assert.rejects(installAgentListing(prisma, deps, seed.actor(seed.admin.id, 'admin', seed.teamB.id), listing.slug,
          installBody()), refused('AGENT_STORE_LISTING_NOT_FOUND'), 'nobody can add a withdrawn listing')
      } finally {
        await removeInstallJobs(prisma, seed)
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})

dbTest('failed document publication removes the new home, pages and every staged attachment', async () => {
  const ledger = await startLedgerStub([MODEL])
  try {
    await withPublisher('install-cleanup', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      const staged: string[] = []
      let failedAgentId = ''
      let failedSpaceId = ''
      let failedHomeId: string | null = null
      try {
        const { listing } = await seedListing(prisma, seed, deps)
        const failing = {
          ...deps,
          files: {
            ...deps.files,
            store: async (...args: Parameters<typeof deps.files.store>) => {
              const stored = await deps.files.store(...args)
              staged.push(stored.attachment.id)
              return stored
            },
          },
          knowledge: {
            ...deps.knowledge,
            publishPage: async (input: Parameters<typeof deps.knowledge.publishPage>[0]) => {
              const page = await prisma.knowledgePage.findUniqueOrThrow({
                where: { id: input.pageId }, select: { spaceId: true, space: { select: { ownerAgentId: true } } },
              })
              failedAgentId = page.space.ownerAgentId ?? ''
              failedSpaceId = page.spaceId
              const agent = await prisma.agent.findUniqueOrThrow({ where: { id: failedAgentId } })
              failedHomeId = (await prisma.channel.findUniqueOrThrow({ where: {
                dmKey: privateAgentHomeKey({ agentId: agent.id, organizationId: seed.otherOrganization.id,
                  ownerUserId: seed.stranger.id }),
              } })).id
              throw new Error('Injected publication failure after document creation')
            },
          },
        }
        await assert.rejects(installAgentListing(prisma, failing,
          seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id), listing.slug,
          installBody({ visibility: 'private' })), /Injected publication failure/)
        assert.ok(failedAgentId && failedSpaceId && failedHomeId)
        assert.equal(await prisma.agent.findUnique({ where: { id: failedAgentId } }), null)
        assert.equal(await prisma.knowledgeSpace.findUnique({ where: { id: failedSpaceId } }), null,
          'the Docs home is removed rather than becoming unowned')
        assert.equal(await prisma.channel.findUnique({ where: { id: failedHomeId ?? '' } }), null)
        assert.ok(staged.length >= 3, 'both instruction files and the failed page staged bytes')
        assert.equal(await prisma.attachment.count({ where: { id: { in: staged } } }), 0)
        assert.equal(await prisma.agentListingInstall.count({ where: { agentId: failedAgentId } }), 0)
        assert.ok(await prisma.agent.findUnique({ where: { id: seed.agents.steward.id } }), 'source agent survives')
      } finally {
        await removeInstallJobs(prisma, seed)
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})

dbTest('final install audit failure removes documents, checklists, schedules and staged files', async () => {
  const ledger = await startLedgerStub([MODEL])
  try {
    await withPublisher('install-audit-cleanup', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      const staged: string[] = []
      let failedAgentId = ''
      let failedHomeId: string | null = null
      let failedSpaceId = ''
      try {
        const { listing } = await seedListing(prisma, seed, deps)
        const tracked = { ...deps, files: { ...deps.files,
          store: async (...args: Parameters<typeof deps.files.store>) => {
            const stored = await deps.files.store(...args)
            staged.push(stored.attachment.id)
            return stored
          },
        } }
        const failedAudit = new Proxy(prisma, {
          get(target, property) {
            if (property !== '$transaction') return Reflect.get(target, property)
            return (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
              target.$transaction((tx) => run(new Proxy(tx, {
                get(transaction, key) {
                  if (key !== 'auditLog') return Reflect.get(transaction, key)
                  return new Proxy(transaction.auditLog, {
                    get(log, operation) {
                      if (operation !== 'create') return Reflect.get(log, operation)
                      return async (input: Prisma.AuditLogCreateArgs) => {
                        if (input.data.action !== 'agent_listing.installed') return log.create(input)
                        failedAgentId = (input.data.metadata as { agentId: string }).agentId
                        const agent = await prisma.agent.findUniqueOrThrow({ where: { id: failedAgentId } })
                        failedHomeId = (await prisma.channel.findUniqueOrThrow({ where: {
                          dmKey: privateAgentHomeKey({ agentId: agent.id, organizationId: seed.otherOrganization.id,
                            ownerUserId: seed.stranger.id }),
                        } })).id
                        const space = await prisma.knowledgeSpace.findFirstOrThrow({ where: { ownerAgentId: failedAgentId } })
                        failedSpaceId = space.id
                        assert.equal(await prisma.agentTodoTemplate.count({ where: { agentId: failedAgentId } }), 1)
                        assert.equal(await prisma.agentTrigger.count({ where: { agentId: failedAgentId } }), 1)
                        throw new Error('Injected final audit failure')
                      }
                    },
                  })
                },
              })))
          },
        })
        await assert.rejects(installAgentListing(failedAudit, tracked,
          seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id), listing.slug,
          installBody({ visibility: 'private' })), /Injected final audit failure/)
        assert.ok(failedAgentId && failedSpaceId && failedHomeId)
        assert.equal(await prisma.agent.findUnique({ where: { id: failedAgentId } }), null)
        assert.equal(await prisma.knowledgeSpace.findUnique({ where: { id: failedSpaceId } }), null)
        assert.equal(await prisma.channel.findUnique({ where: { id: failedHomeId ?? '' } }), null)
        assert.equal(await prisma.agentTodoTemplate.count({ where: { agentId: failedAgentId } }), 0)
        assert.equal(await prisma.agentTrigger.count({ where: { agentId: failedAgentId } }), 0)
        assert.equal(await prisma.attachment.count({ where: { id: { in: staged } } }), 0)
        assert.equal(await prisma.agentListingInstall.count({ where: { agentId: failedAgentId } }), 0)
        assert.equal((await prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id } })).installCount, 0)
      } finally {
        await removeInstallJobs(prisma, seed)
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})
