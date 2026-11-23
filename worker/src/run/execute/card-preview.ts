import { randomUUID } from 'node:crypto'
import { detectSecrets, parseRunId, type AgentCardSpec, type StreamCardPreviewEvent } from '@nessie/schemas'

type Preview = StreamCardPreviewEvent['preview']

// Project only completed display fields. Scan the full field before clipping
// it, and leave markup and URLs to the authenticated final card renderer.
const plain = (text: string | undefined, limit: number): string | undefined => {
  if (!text || /[<>{}`\[\]\u0000-\u001f]|(?:https?:\/\/|www\.)/i.test(text)
    || detectSecrets(text).length) return undefined
  return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`
}

export const cardPreviewDisplay = (card: AgentCardSpec): Preview | undefined => {
  const title = plain(card.title, 120)
  if (!title || card.blocks.some((block) => block.type === 'secret')) return undefined
  const detail = plain(card.subtitle, 300) ?? plain(card.blocks.find((block) => block.type === 'text')?.markdown, 300)
  return { phase: 'display', title, ...(detail ? { detail } : {}) }
}

export const createCardPreviewRecorder = (input: {
  isRestricted: () => boolean
  publish: (data: StreamCardPreviewEvent) => Promise<void>
  runId: string
}) => {
  // Provider ids stay inside the worker. Once execution claims a preview its
  // UUID belongs to that card, even if another tool call reuses a provider id.
  const preparing = new Map<string, string>()
  const publish = async (cardId: string, preview: Preview) => {
    try {
      if (preview.phase !== 'closed' && input.isRestricted()) return
      await input.publish({ runId: parseRunId(input.runId), cardId, preview, content: '' })
    } catch {
      // A preview cannot fail publication of the card or log its contents.
      console.warn('[worker] card preview unavailable', input.runId)
    }
  }
  const discard = async (callId: string) => {
    const cardId = preparing.get(callId)
    preparing.delete(callId)
    if (cardId) await publish(cardId, { phase: 'closed' })
  }
  return {
    start: async (callId: string) => {
      if (preparing.has(callId) || input.isRestricted()) return
      const cardId = randomUUID()
      preparing.set(callId, cardId)
      await publish(cardId, { phase: 'preparing' })
    },
    claim: async (callId: string, signal?: AbortSignal) => {
      const streamed = preparing.get(callId)
      preparing.delete(callId)
      if (!streamed && input.isRestricted()) return undefined
      const cardId = streamed ?? randomUUID()
      if (!streamed) await publish(cardId, { phase: 'preparing' })
      let lastPublish = Promise.resolve()
      let closed = false
      const onAbort = () => { void close() }
      const close = () => {
        if (!closed) {
          closed = true
          signal?.removeEventListener('abort', onAbort)
          lastPublish = lastPublish.then(() => publish(cardId, { phase: 'closed' }))
        }
        return lastPublish
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) await close()
      return {
        cardId,
        display: async (card: AgentCardSpec) => {
          if (closed) return
          const preview = cardPreviewDisplay(card)
          if (preview) {
            lastPublish = lastPublish.then(() => publish(cardId, preview))
            await lastPublish
          }
        },
        close,
      }
    },
    discard,
    reset: async () => { await Promise.all([...preparing.keys()].map(discard)) },
  }
}

export type CardPreviewRecorder = ReturnType<typeof createCardPreviewRecorder>
