import {
  collabSurfaceForPage,
  collectCollabPresence,
  requestCollabPresence,
  type DocumentLaneSignal,
} from '@nessie/knowledge'
import type { PgListener } from '@nessie/runtime'
import {
  collabLocationSentence,
  participantKey,
  type CollabPresenceEvent,
} from '@nessie/schemas'

import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { agentPresenceClientId, presencePublishFor } from './collaboration-presence.js'
import { recordKnowledgeSpaceRead } from './knowledge-basis.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage } from './knowledge-page-gate.js'
import { canReadPageVersions, recordPageVersionRead } from './knowledge.js'

/**
 * `kb_page_presence`: who is in a document or spreadsheet right now, and
 * where — the agent's view of the strip a person sees at the top of the page.
 *
 * Admission is `kb_page_read`'s exactly, and so is the disclosure record: the
 * space and the page's versions, because the answer carries the page's own
 * headings; the participants' names are directory data the run's room already
 * holds. Nothing is stored anywhere: the answer is a bounded listen over the
 * page's live lane for whoever re-announces themselves within one window.
 *
 * docs/standards/collaboration-presence.md
 */

export const NOBODY_ELSE = 'Nobody else is in this document.'

/** Feed one page's lane signals off the process's shared LISTEN connection. */
const laneSubscriber = (listener: PgListener, channel: string, pageId: string) =>
  (onEvent: (signal: DocumentLaneSignal) => void): (() => void) =>
    listener.subscribe(channel, (payload) => {
      let envelope: unknown
      try { envelope = JSON.parse(payload) } catch { return }
      if (!envelope || typeof envelope !== 'object') return
      const { kind, document } = envelope as { kind?: unknown; document?: unknown }
      if (kind !== 'document' || !document || typeof document !== 'object') return
      const lane = document as { pageId?: unknown; event?: unknown; data?: unknown }
      if (lane.pageId !== pageId || typeof lane.event !== 'string') return
      onEvent({ event: lane.event, data: lane.data })
    })

/** One line per participant, most recent first; two tabs or two runs are one participant. */
const renderLines = async (
  context: BuiltinToolRuntimeContext,
  participants: readonly CollabPresenceEvent[],
): Promise<string[]> => {
  const latest = new Map<string, CollabPresenceEvent>()
  for (const event of participants) {
    const key = participantKey(event.participant)
    if (!latest.has(key)) latest.set(key, event)
  }
  const unnamed = [...latest.values()].flatMap((event) => [
    ...(event.participant.type === 'user' && !event.participant.displayName ? [event.participant.id] : []),
    ...(event.participant.actingForUserId ? [event.participant.actingForUserId] : []),
  ])
  let names: ReadonlyMap<string, string | null> = new Map()
  if (unnamed.length > 0) {
    try { names = await toolPersonReader(context)(unnamed) } catch { /* Fall back to the stamped names. */ }
  }
  return [...latest.values()].map((event) => {
    const { participant } = event
    const name = participant.displayName ?? names.get(participant.id) ?? (participant.type === 'user' ? 'A person' : 'An agent')
    const actingFor = participant.actingForUserId ? names.get(participant.actingForUserId) : null
    const who = participant.type === 'user'
      ? 'person'
      : actingFor ? `agent, for ${actingFor}` : 'agent'
    return `${name} (${who}) — ${collabLocationSentence(event)}`
  })
}

export const runKbPagePresenceTool = async (
  context: BuiltinToolRuntimeContext,
  input: { pageId: string },
): Promise<ToolExecutionResult> => {
  const pageId = input.pageId.trim()
  if (!pageId) throw new Error('pageId is required.')
  const answer = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary: `pageId=${pageId}`, outputPreview, toolName: 'kb_page_presence' })

  const readable = await openReadablePage(context, pageId)
  if ('refused' in readable) return answer(readable.refused)
  // The anchors are the page's own headings, so every retained version must be
  // readable — the same rule the live lane holds a person to.
  if (!(await canReadPageVersions(context, readable.page, readable.disclosureViewer))) {
    return answer(ACCESS_DENIED_MESSAGE)
  }
  recordKnowledgeSpaceRead(context, [readable.space])
  await recordPageVersionRead(context, readable.page)

  if (!collabSurfaceForPage(readable.page)) return answer(NOBODY_ELSE)
  if (!context.pgListener) {
    return answer('Who is in this document cannot be seen from here right now.')
  }
  const organizationId = String(context.channel.organizationId)
  const requestFrom = agentPresenceClientId(context.run.id)
  const snapshot = await collectCollabPresence({
    resourceId: pageId,
    requestFrom,
    publishRequest: () => requestCollabPresence(presencePublishFor(context), {
      organizationId, resourceId: pageId, fromClientId: requestFrom,
    }),
    subscribe: laneSubscriber(context.pgListener, context.realtimeTransport.notificationChannel, pageId),
  })
  const lines = await renderLines(context, snapshot.participants)
  return answer(lines.length > 0 ? lines.join('\n') : NOBODY_ELSE)
}
