import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import { writeScopedSetting } from '@nessie/runtime'
import { AGENT_AVATAR_STYLE_SETTING_KEY, type AgentAvatarStyle, type AgentInstallBody } from '@nessie/schemas'

import {
  executePortraitDrawJob,
  installAgentListing,
  planTeamPortraitRedraw,
  type PortraitDrawDeps,
} from '../src/index.js'
import {
  agentStoreTestDeps,
  createPublishedListing,
  dbTest,
  startLedgerStub,
  withPublisher,
  type PublisherSeed,
} from './agent-store-db-fixture.js'

/**
 * Stock portraits and team redraws against the real schema
 * (docs/standards/agent-portraits.md): a listing's stock is drawn once per
 * style and kept in the publishing organisation; an install copies the stock
 * for the installing team's style at no charge; a team redraw keeps uploads
 * and matching portraits, swaps stock for free and draws the rest.
 */

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='

const drawDeps = (files: PortraitDrawDeps['files'], prisma: PrismaClient) => {
  const calls = { images: 0, prompts: 0 }
  const deps: PortraitDrawDeps = {
    files,
    imageRequest: async () => {
      calls.images += 1
      return new Response(JSON.stringify({ data: [{ b64_json: PNG }] }), { status: 200 })
    },
    ledgerIdentity: null,
    modelConfig: { apiKey: 'lk_portrait_fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' },
    prisma,
    writePrompt: async () => { calls.prompts += 1; return { text: 'A cute fox colleague.' } },
  }
  return { calls, deps }
}

const setTeamStyle = (prisma: PrismaClient, seed: PublisherSeed, organizationId: string, teamId: string,
  value: AgentAvatarStyle) => writeScopedSetting(prisma, {
  key: AGENT_AVATAR_STYLE_SETTING_KEY, locked: false, organizationId, scope: 'team', teamId,
  updatedByUserId: seed.owner.id, value,
})

const installBody = (): AgentInstallBody => ({
  apps: [],
  include: { checklists: false, documents: false, learned: false, schedules: false },
  modelSubscriptionId: null,
  modelTier: 'medium',
  name: 'Fox Desk',
  tools: [],
  visibility: 'team',
})

dbTest('a listing\'s stock is drawn once per style, and an install takes it free in its team\'s style', async () => {
  const ledger = await startLedgerStub([{ model: 'deepseek-v4-flash', provider: 'deepseek' }])
  try {
    await withPublisher('portrait-stock', async (prisma, seed) => {
      const { cleanup, deps } = agentStoreTestDeps(prisma, { modelCatalogue: async () => ledger.access })
      try {
        const { listing } = await createPublishedListing(prisma, {
          audience: 'global', createdByUserId: seed.owner.id, organizationId: seed.organization.id, teamId: seed.teamA.id,
        })
        const { calls, deps: draw } = drawDeps(deps.files, prisma)
        const job = { payload: {
          billing: { organizationId: seed.organization.id, teamId: seed.teamA.id, userId: seed.owner.id },
          target: { kind: 'listing', listingId: listing.id, preset: 'woodland-guides' },
        } }
        await executePortraitDrawJob(draw, job)
        await executePortraitDrawJob(draw, job)
        assert.equal(calls.images, 1, 'a style already drawn is never drawn again')
        const stock = await prisma.agentPortrait.findUniqueOrThrow({
          include: { attachment: true },
          where: {
            ownerKind_ownerId_memberKey_style: {
              ownerKind: 'listing',
              ownerId: listing.id,
              memberKey: '',
              style: 'woodland-guides',
            },
          },
        })
        assert.equal(stock.attachment.organizationId, seed.organization.id, 'stock lives with the publisher')

        await setTeamStyle(prisma, seed, seed.otherOrganization.id, seed.otherTeam.id, { preset: 'woodland-guides' })
        const asStranger = seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
        const installed = await installAgentListing(prisma, deps, asStranger, listing.slug, installBody())
        const agent = await prisma.agent.findUniqueOrThrow({ where: { id: installed.agentId } })
        assert.equal(agent.avatarOrigin, 'stock')
        assert.deepEqual(agent.avatarStyle, { preset: 'woodland-guides' })
        assert.equal(agent.avatarBackgroundColor, stock.backgroundColor)
        assert.ok(agent.avatarAttachmentId && agent.avatarAttachmentId !== stock.attachmentId, 'a copy, not the stock')
        const copy = await prisma.attachment.findUniqueOrThrow({ where: { id: agent.avatarAttachmentId ?? '' } })
        assert.equal(copy.organizationId, seed.otherOrganization.id)
        assert.equal(calls.images, 1, 'installing draws nothing')
      } finally {
        await cleanup()
      }
    })
  } finally {
    await ledger.close()
  }
})

dbTest('a team redraw keeps uploads and matches, and draws the rest in the team\'s style', async () => {
  await withPublisher('portrait-redraw', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      await setTeamStyle(prisma, seed, seed.organization.id, seed.teamA.id, { preset: 'retro-helpers' })
      const upload = await prisma.attachment.create({ data: {
        filename: 'me.png', kind: 'image', mime: 'image/png', organizationId: seed.organization.id,
        sizeBytes: 1n, storageKey: `portrait-${seed.organization.id}`,
      } })
      await prisma.agent.update({
        data: { avatarAttachmentId: upload.id, avatarOrigin: 'uploaded' }, where: { id: seed.agents.steward.id },
      })
      const editActor = { organizationId: seed.organization.id, teamId: seed.teamA.id, userId: seed.admin.id }
      const { agentIds, summary } = await planTeamPortraitRedraw(prisma, {
        editActor, organizationId: seed.organization.id, teamId: seed.teamA.id,
      })
      assert.deepEqual(summary.style, { preset: 'retro-helpers' })
      assert.equal(summary.uploaded, 1, 'a person\'s own picture is kept')
      assert.equal(agentIds.includes(seed.agents.steward.id), false)
      assert.equal(agentIds.includes(seed.agents.builtIn.id), false, 'a built-in agent is not the team\'s to restyle')
      assert.equal(summary.billed, agentIds.length)

      const target = agentIds[0]
      assert.ok(target)
      const { calls, deps: draw } = drawDeps(deps.files, prisma)
      await executePortraitDrawJob(draw, { payload: {
        billing: { organizationId: seed.organization.id, teamId: seed.teamA.id, userId: seed.owner.id },
        target: { agentId: target, kind: 'agent', style: summary.style },
      } })
      const drawn = await prisma.agent.findUniqueOrThrow({ where: { id: target } })
      assert.equal(drawn.avatarOrigin, 'generated')
      assert.deepEqual(drawn.avatarStyle, { preset: 'retro-helpers' })
      assert.equal(calls.images, 1)
      const again = await planTeamPortraitRedraw(prisma, {
        editActor, organizationId: seed.organization.id, teamId: seed.teamA.id,
      })
      assert.equal(again.summary.current, 1, 'a portrait already in the style is left alone')
      assert.equal(again.agentIds.includes(target), false)
    } finally {
      await cleanup()
    }
  })
})
