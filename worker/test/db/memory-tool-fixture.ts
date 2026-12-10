import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { askerPayload, embedQuestion, roomRun, type Room, type Seed } from './memory-gating-fixture.js'

/** Any model call beyond the one embedding a read or a save may make. */
export const generativeCalls: string[] = []
export const modelClient = new Proxy({ embed: embedQuestion, embeddingModel: 'test-embedding' } as Record<string, unknown>, {
  get: (target, property) => property in target || typeof property !== 'string'
    ? target[property as string]
    : () => {
      generativeCalls.push(property)
      throw new Error(`unexpected model call: ${property}`)
    },
})

/**
 * A run in a room, as run setup leaves it: on a live person's own turn their
 * turn is opened on the sink with what their disclosure viewer may open.
 */
export const toolRun = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  room: Room,
  asker: { live: boolean; userId: string; messageId?: string },
) => {
  const sink = createConsumedSourceSink()
  const payload = await askerPayload(prisma, s, asker.userId)
  if (asker.live) {
    const viewer = await resolveDisclosureViewer(prisma, payload as never, s.organizationId, s.teamId, {
      kind: 'local', organizationId: s.organizationId, userId: asker.userId,
    })
    assert.equal(viewer.kind, 'user')
    if (viewer.kind === 'user') {
      sink.openRequestedReads({
        messageId: asker.messageId ?? randomUUID(),
        scopeKeys: new Set(viewer.scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)),
        userId: asker.userId,
      })
    }
  }
  const run = roomRun(s, room, sink)
  const context = {
    actorContext: payload.actorContext,
    agentId: run.agent.id,
    agentKind: run.agent.agentKind,
    channel: { id: room.channelId, organizationId: s.organizationId, owningTeamId: s.teamId, projectId: s.projectId },
    consumedSources: sink,
    ledgerIdentity: null,
    memoryCaptureConfig: { modelClient, pool },
    prisma,
    realtimeTransport: {},
    run: { id: run.run.id, messageId: randomUUID(), threadId: run.run.threadId },
    runContext: run,
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { context, run, sink }
}

export const memoryIdsIn = (output: string): string[] => [...output.matchAll(/memoryId=([0-9a-f-]{36})/g)]
  .map((match) => match[1] ?? '').sort()
