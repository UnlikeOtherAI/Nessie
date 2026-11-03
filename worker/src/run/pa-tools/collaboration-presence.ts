import {
  collabSurfaceForPage,
  createKnowledgePresenceService,
  publishCollabPresence,
  publishCollabPresenceLeave,
  type KnowledgePresenceDeps,
} from '@nessie/knowledge'
import {
  COLLAB_PRESENCE_LIMITS,
  fallbackAgentBackgroundColor,
  participantKey,
  type CollabDetail,
  type CollabLocation,
  type CollabParticipant,
  type CollabPresenceFrame,
  type CollabSurface,
} from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId } from './access.js'

/**
 * An agent working on a page is in the room, the way a person is.
 *
 * The worker publishes the same `collab.presence` frames a browser pane does,
 * through the same door, only after the tool's own page opener admitted the
 * read or write — so an agent never announces itself on a page it could not
 * open. The mode is what the tool structurally does (`kb_page_read` reads,
 * `kb_document_edit` writes), never a judgement about content.
 *
 * Agents heartbeat only inside a running tool call: between calls the 30 s
 * peer expiry removes them, which is the right answer — a run that is
 * thinking is not in the document — and the run's end removes them at once
 * through the registry.
 *
 * Publishing is best-effort by construction: a dropped frame costs a peer one
 * heartbeat of staleness, and failing a real edit over a cosmetic frame would
 * be the wrong trade.
 *
 * docs/standards/collaboration-presence.md
 */

/**
 * A run is one presence client on a page's lane. Not `runId:pageId`: a frame's
 * `clientId` is capped at 64 characters, two uuids and a colon are 73, and the
 * frame would be refused. The page is the lane, so it is not needed anyway.
 */
export const agentPresenceClientId = (runId: string): string => `run:${runId}`

/** The run's agent as presence names it, with whom it acts for when there is somebody. */
export const collabParticipantFor = async (
  context: BuiltinToolRuntimeContext,
): Promise<CollabParticipant> => {
  const agent = await context.prisma.agent.findFirst({
    where: { id: context.agentId, organizationId: String(context.channel.organizationId) },
    select: { name: true, avatarBackgroundColor: true },
  })
  const actingForUserId = resolveEffectiveUserId(context)
  return {
    type: 'agent',
    id: context.agentId,
    runId: context.run.id,
    ...(actingForUserId ? { actingForUserId } : {}),
    displayName: agent?.name ?? 'Agent',
    // The agent's own avatar colour, so its tile and marks look like it
    // everywhere else in the product.
    color: agent?.avatarBackgroundColor ?? fallbackAgentBackgroundColor(context.agentId),
  }
}

/** The run's lane publish, through its own transport. */
export const presencePublishFor = (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'realtimeTransport'>,
): KnowledgePresenceDeps => ({
  prisma: context.prisma,
  publish: async (event, input) => {
    await context.realtimeTransport.publishDocumentEphemeral(input.pageId, input.organizationId, event, input.data)
  },
})

export type AgentPresenceLocation = Omit<CollabLocation, 'resourceId' | 'surface'>

export type AgentPresencePublisher = {
  /** The tool is here now, doing this. The first frame is the join. */
  announce: (location: AgentPresenceLocation, detail?: CollabDetail) => Promise<void>
  /** Re-send the last frame every `heartbeatMs` until `work` settles. */
  heartbeatWhile: <T>(work: () => Promise<T>) => Promise<T>
  /** The work landed: keep the anchor, clear the detail. */
  settle: (location?: AgentPresenceLocation) => Promise<void>
  /** Off this page now. */
  leave: () => Promise<void>
}

export type AgentPresencePublisherOptions = {
  resourceId: string
  surface: CollabSurface
  canWrite: boolean
  now?: () => Date
  heartbeatMs?: number
}

type PresencePage = Parameters<typeof collabSurfaceForPage>[0] & { id: string }

/**
 * `kb_page_read`: the agent is reading the whole page. Nothing follows it —
 * the 30 s expiry removes the agent once it stops reading.
 */
export const announcePageRead = async (context: BuiltinToolRuntimeContext, page: PresencePage): Promise<void> => {
  const surface = collabSurfaceForPage(page)
  if (!surface) return
  await createAgentPresencePublisher(context, { resourceId: page.id, surface, canWrite: false })
    .announce({ mode: 'reading', anchor: null })
}

/**
 * A write tool's whole presence: announce where it writes, heartbeat while the
 * work runs, settle when it ends however it ends. A page with no presence
 * surface simply runs the work.
 */
export const writingInPage = async <T>(
  context: BuiltinToolRuntimeContext,
  page: PresencePage,
  anchor: CollabLocation['anchor'],
  work: () => Promise<T>,
): Promise<T> => {
  const surface = collabSurfaceForPage(page)
  if (!surface) return work()
  // Only reached past the tool's own write gate, so the grant is real.
  const presence = createAgentPresencePublisher(context, { resourceId: page.id, surface, canWrite: true })
  await presence.announce({ mode: 'writing', anchor })
  try {
    return await presence.heartbeatWhile(work)
  } finally {
    await presence.settle()
  }
}

/** Built per tool call: the frame budget is closure state of this one publisher. */
export const createAgentPresencePublisher = (
  context: BuiltinToolRuntimeContext,
  options: AgentPresencePublisherOptions,
): AgentPresencePublisher => {
  const organizationId = String(context.channel.organizationId)
  const clientId = agentPresenceClientId(context.run.id)
  const service = createKnowledgePresenceService(presencePublishFor(context))
  const now = options.now ?? (() => new Date())
  const heartbeatMs = options.heartbeatMs ?? COLLAB_PRESENCE_LIMITS.heartbeatMs
  // The leave names the agent, so receivers drop only this run's own client.
  const entry = {
    organizationId, resourceId: options.resourceId, clientId,
    participantKey: participantKey({ type: 'agent', id: context.agentId }),
  }
  let participant: Promise<CollabParticipant> | null = null
  let last: { location: CollabLocation; detail?: CollabDetail } | null = null

  const send = async (reason: CollabPresenceFrame['reason']): Promise<void> => {
    if (!last) return
    const frame: CollabPresenceFrame = {
      clientId,
      reason,
      location: last.location,
      ...(last.detail ? { detail: last.detail } : {}),
      ts: now().toISOString(),
    }
    try {
      participant ??= collabParticipantFor(context)
      await publishCollabPresence(service, {
        organizationId,
        resourceId: options.resourceId,
        surface: options.surface,
        frame,
        participant: await participant,
        canWrite: options.canWrite,
        budget: service.budget,
      })
      context.presence?.remember(entry)
    } catch {
      // Ephemeral by design; the next frame supersedes this one.
    }
  }

  const locate = (location: AgentPresenceLocation): CollabLocation => ({
    surface: options.surface,
    resourceId: options.resourceId,
    ...location,
  })

  return {
    announce: async (location, detail) => {
      const reason = last ? 'move' : 'join'
      last = { location: locate(location), ...(detail ? { detail } : {}) }
      await send(reason)
    },
    heartbeatWhile: async (work) => {
      const timer = setInterval(() => { void send('heartbeat') }, heartbeatMs)
      try {
        return await work()
      } finally {
        clearInterval(timer)
      }
    },
    settle: async (location) => {
      const at = location ? locate(location) : last?.location
      if (!at) return
      // A spreadsheet keeps its detail's shape with the draft cleared; a
      // document carries none.
      last = { location: at, ...(options.surface === 'spreadsheet' ? { detail: { surface: 'spreadsheet', draft: null } } : {}) }
      await send('move')
    },
    leave: async () => {
      try {
        await publishCollabPresenceLeave(service, entry)
        context.presence?.forget(entry)
      } catch {
        // Peers wait out the expiry instead of seeing the tile disappear.
      }
    },
  }
}
