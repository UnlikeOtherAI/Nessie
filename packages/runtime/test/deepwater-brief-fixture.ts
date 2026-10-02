import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import type { ScopedPgClient } from '@nessie/db'
import {
  LedgerScopeBriefSchema,
  type DeepWaterBriefInput,
  type DeepWaterRequesterIdentity,
  type LedgerScopeBrief,
} from '@nessie/schemas'

import {
  insertDeepWaterBriefRun,
  type DeepWaterBriefRunInsertResult,
  type DeepWaterBriefRunOrigin,
} from '../src/deepwater-brief-run-insert.js'
import { createRuntimeOriginalContentFixture } from './helpers/original-content-fixture.js'

export type BriefFixture = {
  pool: Pool
  prisma: PrismaClient
  run: <T>(body: () => Promise<T>) => Promise<T>
  withConnection: <T>(body: (client: ScopedPgClient) => Promise<T>) => Promise<T>
  ids: {
    organization: string
    project: string
    team: string
    channel: string
    thread: string
    requester: string
    agent: string
    originRun: string
    connector: string
  }
  identity: DeepWaterRequesterIdentity
  cleanup: () => Promise<void>
}

export const briefInput = (overrides: Partial<DeepWaterBriefInput> = {}): DeepWaterBriefInput => ({
  schemaVersion: 1,
  topic: 'Heat pumps in older houses',
  context: null,
  pillars: null,
  settings: { depth: 'light' },
  originRootMessageId: null,
  ...overrides,
})

/** Real UOA issuance and product-created parents, owned by the protected disposable fixture. */
export const seedBriefFixture = async (): Promise<BriefFixture> => {
  const original = createRuntimeOriginalContentFixture()
  const identity = original.externalIdentity
  if (!identity || identity.tokenVersion === null) {
    await original.close()
    throw new Error('The original DeepWater fixture session must carry its issued UOA identity.')
  }
  const ids = {
    organization: original.organizationId,
    project: original.projectId,
    team: original.teamId,
    channel: randomUUID(),
    thread: randomUUID(),
    requester: original.personId,
    agent: randomUUID(),
    originRun: randomUUID(),
    connector: randomUUID(),
  }
  try {
    await original.run(async () => {
      const channel = await original.contentPrisma.channel.create({ data: {
        id: ids.channel,
        label: 'DeepWater briefs',
        slug: `deepwater-briefs-${ids.channel}`,
        organizationId: ids.organization,
        projectId: ids.project,
        teamId: ids.team,
      } })
      await original.contentPrisma.thread.create({ data: {
        id: ids.thread,
        channelId: channel.id,
        startedByUserId: ids.requester,
      } })
      await original.contentPrisma.agent.create({ data: {
        id: ids.agent,
        name: 'DeepWater research agent',
        organizationId: ids.organization,
        teamId: ids.team,
        projectId: ids.project,
      } })
      await original.contentPrisma.run.create({ data: {
        id: ids.originRun,
        agentId: ids.agent,
        threadId: ids.thread,
        organizationId: ids.organization,
        teamId: ids.team,
        principalUserId: ids.requester,
        status: 'completed',
      } })
      const catalog = await original.contentPrisma.mcpCatalogEntry.findFirst({
        where: { name: 'deep-water', organizationId: null, visibility: 'public' },
        select: { id: true },
      })
      if (!catalog) throw new Error('The protected fixture requires the committed DeepWater MCP catalogue entry.')
      await original.contentPrisma.mcpServerInstance.create({ data: {
        id: ids.connector,
        catalogEntryId: catalog.id,
        organizationId: ids.organization,
        scopeType: 'team',
        scopeId: ids.team,
        installedBy: ids.requester,
        lifecycleState: 'active',
      } })
    })
    const run = <T>(body: () => Promise<T>) => original.run(body)
    return {
      pool: original.pool,
      prisma: original.prisma,
      run,
      withConnection: original.withConnection,
      ids,
      identity: {
        subject: identity.subject,
        organizationId: identity.organizationId,
        teamId: identity.teamId,
        tokenVersion: identity.tokenVersion,
      },
      cleanup: () => original.close(),
    }
  } catch (error) {
    await original.close().catch(() => undefined)
    throw error
  }
}

export const personOrigin = (actionId: string = randomUUID()): DeepWaterBriefRunOrigin => ({
  kind: 'person',
  actionId,
})

export const agentOrigin = (fixture: BriefFixture, toolCallId = `call_${randomUUID()}`): DeepWaterBriefRunOrigin => ({
  kind: 'agent',
  agentId: fixture.ids.agent,
  runId: fixture.ids.originRun,
  toolCallId,
  principalUserId: fixture.ids.requester,
})

export const insertBrief = (
  fixture: BriefFixture,
  origin: DeepWaterBriefRunOrigin = personOrigin(),
): Promise<DeepWaterBriefRunInsertResult> => fixture.run(() => fixture.prisma.$transaction((tx) =>
  insertDeepWaterBriefRun(tx, {
    organizationId: fixture.ids.organization,
    teamId: fixture.ids.team,
    connectorId: fixture.ids.connector,
    requestedByUserId: fixture.ids.requester,
    channelId: fixture.ids.channel,
    threadId: fixture.ids.thread,
    identity: fixture.identity,
    input: briefInput(),
    sourceScopes: [{ scopeType: 'channel', scopeId: fixture.ids.channel }],
    disclosureSources: [{ sourceChannelId: fixture.ids.channel, sourceAuthorUserId: fixture.ids.requester }],
    origin,
  })))

export const scopeBrief = (state: 'drafting' | 'launched' | 'cancelled', revision = 2): LedgerScopeBrief =>
  LedgerScopeBriefSchema.parse({
    state,
    revision,
    topic: 'Heat pumps in older houses',
    reply: null,
    pillars: ['Costs'],
    settings: {
      depth: 'light',
      chapter_depth: 'standard',
      search_quality: 'standard',
      languages: [],
      output_language: 'en',
      recency: 'any',
      writing_style: 'standard',
    },
    locked_settings: [],
    open_questions: [],
    analysis: null,
    ready: true,
  })
