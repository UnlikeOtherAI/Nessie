import {
  VoiceStreamServerFrameSchema,
  type VoiceStreamClientFrame,
  type VoiceStreamServerFrame,
  type VoiceTranscriptFragment,
  type VoiceUsageSnapshot,
} from '@nessie/schemas'

import { getBaseUrl } from '../../lib/api-client'
import { websocketAuthProtocols } from '../agents/realtime-snapshot'

/**
 * Authenticated app-to-Nessie WebSocket open for the duration of a voice call.
 *
 * Strictly carries JSON control frames (numbered transcript batches with
 * acknowledgements, GPT-Live delegation requests/results, Gemini tool
 * calls/results, usage updates, and call-end signals). Raw audio is never
 * transmitted over this socket.
 */

const DELEGATION_TIMEOUT_MS = 180_000
const TOOL_CALL_TIMEOUT_MS = 30_000
const FLUSH_TIMEOUT_MS = 2_000
const RECONNECT_DELAY_MS = 1_000

const RAW_AUDIO_FIELDS = ['audio', 'pcm', 'audioBase64', 'audioData', 'realtimeInput'] as const

const hasRawAudioField = (frame: Record<string, unknown>): boolean =>
  RAW_AUDIO_FIELDS.some((key) => key in frame)

/** Redacts secret query parameters from URLs or error strings before surfacing/logging. */
export const redactVoiceUrlSecrets = (value: string): string =>
  value
    .replace(/([?&](?:access_token|token|key)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(bearer\s+)[^\s]+/gi, '$1[redacted]')

/** Resolves the WebSocket URL for `/api/v1/messaging/voice/sessions/:id/stream`. */
export const resolveVoiceStreamUrl = (streamPath: string): string => {
  const baseUrl = getBaseUrl()
  const origin = baseUrl || window.location.origin
  const url = new URL(streamPath, origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

export type VoiceStreamDelegationResult = {
  delegationId: string
  content: string
}

export type VoiceStreamToolResult = {
  result: Record<string, unknown>
  replayed: boolean
  catalog?: {
    revision: string
    sequence: number
    functionDeclarations: Array<Record<string, unknown>>
  }
}

export type VoiceStreamSocketDeps = {
  streamPath: string
  getToken?: () => string | null
  createSocket?: (url: string, protocols?: string | string[]) => WebSocket
  onAssistantReply?: (text: string) => void
  onChatUpdated?: (threadId: string) => void
  onRecordWritten?: () => void
  onTranscriptAck?: (ack: { batchNumber: number; complete: boolean; partial: boolean }) => void
}

export type VoiceStreamSocket = {
  connect: () => Promise<void>
  isOpen: () => boolean
  sendTranscriptBatch: (input: {
    lines: VoiceTranscriptFragment[]
    final?: boolean
    durationMs?: number
  }) => Promise<boolean>
  flushPendingBatches: () => Promise<void>
  requestDelegation: (delegationId: string, offsetMs?: number) => Promise<VoiceStreamDelegationResult>
  requestTool: (input: {
    providerCallId: string
    name: string
    args: Record<string, unknown>
  }) => Promise<VoiceStreamToolResult>
  reportUsage: (input: {
    sequence: number
    ledgerSessionId?: string
    model?: string
    seconds?: number
    standbySeconds?: number
    usage?: VoiceUsageSnapshot | null
    complete?: boolean
    confirmed?: boolean
  }) => void
  sendCallEnd: (durationMs: number) => void
  /** The app is ending the call because credits ran out; the final batch records it. */
  endForCredits: () => void
  close: () => void
}

type PendingBatch = {
  batchNumber: number
  lines: VoiceTranscriptFragment[]
  final?: boolean
  durationMs?: number
  endedFor?: 'credits_exhausted'
}

const batchFrame = (batch: PendingBatch) => ({
  type: 'transcript.batch' as const,
  batchNumber: batch.batchNumber,
  lines: batch.lines,
  ...(batch.final !== undefined ? { final: batch.final } : {}),
  ...(batch.durationMs !== undefined ? { durationMs: batch.durationMs } : {}),
  ...(batch.endedFor ? { endedFor: batch.endedFor } : {}),
})

export const createVoiceStreamSocket = (deps: VoiceStreamSocketDeps): VoiceStreamSocket => {
  let socket: WebSocket | null = null
  let endedFor: PendingBatch['endedFor']
  let closed = false
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let nextBatchNumber = 0
  let highestAckedBatch = 0
  let connectPromise: Promise<void> | null = null

  const pendingBatches = new Map<number, PendingBatch>()
  const batchWaiters = new Map<number, Array<(acked: boolean) => void>>()
  const pendingDelegations = new Map<
    string,
    {
      resolve: (value: VoiceStreamDelegationResult) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const pendingTools = new Map<
    string,
    {
      resolve: (value: VoiceStreamToolResult) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()

  const transmit = (frame: VoiceStreamClientFrame): boolean => {
    if (closed || socket?.readyState !== WebSocket.OPEN) return false
    if (hasRawAudioField(frame as unknown as Record<string, unknown>)) return false
    socket.send(JSON.stringify(frame))
    return true
  }

  const replayUnackedBatches = (): void => {
    const numbers = [...pendingBatches.keys()].sort((a, b) => a - b)
    for (const num of numbers) {
      const batch = pendingBatches.get(num)
      if (!batch) continue
      transmit(batchFrame(batch))
    }
  }

  const resolveBatchWaiters = (upToBatch: number, acked: boolean): void => {
    for (const [num, waiters] of batchWaiters.entries()) {
      if (num <= upToBatch) {
        batchWaiters.delete(num)
        for (const waiter of waiters) waiter(acked)
      }
    }
  }

  const handleServerFrame = (frame: VoiceStreamServerFrame): void => {
    switch (frame.type) {
      case 'ready':
        if (frame.lastTranscriptBatch > highestAckedBatch) {
          highestAckedBatch = frame.lastTranscriptBatch
          for (const key of pendingBatches.keys()) {
            if (key <= highestAckedBatch) pendingBatches.delete(key)
          }
          resolveBatchWaiters(highestAckedBatch, true)
        }
        replayUnackedBatches()
        break
      case 'transcript.ack':
        if (frame.batchNumber > highestAckedBatch) highestAckedBatch = frame.batchNumber
        for (const key of pendingBatches.keys()) {
          if (key <= highestAckedBatch) pendingBatches.delete(key)
        }
        resolveBatchWaiters(highestAckedBatch, true)
        deps.onTranscriptAck?.({
          batchNumber: frame.batchNumber,
          complete: frame.complete,
          partial: frame.partial,
        })
        if (frame.messageId || frame.complete) deps.onRecordWritten?.()
        break
      case 'delegation.result': {
        const entry = pendingDelegations.get(frame.delegationId)
        if (!entry) break
        clearTimeout(entry.timer)
        pendingDelegations.delete(frame.delegationId)
        entry.resolve({ delegationId: frame.delegationId, content: frame.content })
        break
      }
      case 'delegation.status': {
        if (frame.status !== 'failed') break
        const entry = pendingDelegations.get(frame.delegationId)
        if (!entry) break
        clearTimeout(entry.timer)
        pendingDelegations.delete(frame.delegationId)
        entry.reject(new Error(frame.detail ?? 'Agent delegation failed.'))
        break
      }
      case 'tool.result': {
        const entry = pendingTools.get(frame.providerCallId)
        if (!entry) break
        clearTimeout(entry.timer)
        pendingTools.delete(frame.providerCallId)
        entry.resolve({
          result: frame.result,
          replayed: frame.replayed,
          ...(frame.catalog ? { catalog: frame.catalog } : {}),
        })
        break
      }
      case 'assistant.reply':
        deps.onAssistantReply?.(frame.text)
        break
      case 'chat.updated':
        deps.onChatUpdated?.(frame.threadId)
        break
      case 'error':
      case 'pong':
        break
    }
  }

  const openSocket = (): Promise<void> => {
    if (closed) return Promise.resolve()
    if (connectPromise) return connectPromise
    const token = deps.getToken?.() ?? null
    const url = resolveVoiceStreamUrl(deps.streamPath)
    const protocols = token ? websocketAuthProtocols(token) : undefined
    const createWs = deps.createSocket
      ?? ((target: string, subprotocols?: string | string[]) =>
        (subprotocols ? new WebSocket(target, subprotocols) : new WebSocket(target)))

    connectPromise = new Promise<void>((resolve, reject) => {
      const ws = createWs(url, protocols)
      socket = ws
      let settled = false

      ws.onopen = () => {
        if (closed || socket !== ws) {
          ws.close()
          if (!settled) { settled = true; reject(new Error('Call stream closed.')) }
          return
        }
        replayUnackedBatches()
        if (!settled) { settled = true; resolve() }
      }
      ws.onmessage = (event: MessageEvent<string>) => {
        if (closed || socket !== ws || typeof event.data !== 'string') return
        try {
          const parsed = VoiceStreamServerFrameSchema.safeParse(JSON.parse(event.data))
          if (parsed.success) handleServerFrame(parsed.data)
        } catch {
          // Ignore malformed JSON frames.
        }
      }
      ws.onerror = () => {
        if (!settled) {
          settled = true
          reject(new Error('Could not connect the Nessie call control socket.'))
        }
      }
      ws.onclose = () => {
        if (socket !== ws) return
        socket = null
        connectPromise = null
        if (!settled) {
          settled = true
          reject(new Error('The Nessie call control socket closed before opening.'))
          return
        }
        if (!closed && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null
            if (!closed) void openSocket().catch(() => undefined)
          }, RECONNECT_DELAY_MS)
        }
      }
    }).finally(() => {
      if (socket?.readyState !== WebSocket.OPEN) connectPromise = null
    })

    return connectPromise
  }

  const waitForBatchAck = (batchNumber: number, timeoutMs = FLUSH_TIMEOUT_MS): Promise<boolean> => {
    if (highestAckedBatch >= batchNumber) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (acked: boolean) => {
        clearTimeout(timer)
        resolve(acked)
      }
      const timer = setTimeout(() => done(false), timeoutMs)
      const list = batchWaiters.get(batchNumber) ?? []
      list.push(done)
      batchWaiters.set(batchNumber, list)
    })
  }

  const flushPendingBatches = async (): Promise<void> => {
    const keys = [...pendingBatches.keys()]
    if (keys.length === 0) return
    const highest = Math.max(...keys)
    replayUnackedBatches()
    await waitForBatchAck(highest, FLUSH_TIMEOUT_MS)
  }

  return {
    connect: () => openSocket(),
    isOpen: () => !closed && socket?.readyState === WebSocket.OPEN,

    sendTranscriptBatch: async (input) => {
      if (closed) return false
      if (input.lines.length === 0 && !input.final) return true
      nextBatchNumber += 1
      const batchNumber = nextBatchNumber
      const entry: PendingBatch = {
        batchNumber,
        lines: input.lines,
        ...(input.final !== undefined ? { final: input.final } : {}),
        ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
        ...(input.final && endedFor ? { endedFor } : {}),
      }
      pendingBatches.set(batchNumber, entry)
      transmit(batchFrame(entry))
      return waitForBatchAck(batchNumber, input.final ? FLUSH_TIMEOUT_MS : 1_500)
    },

    flushPendingBatches,

    requestDelegation: async (delegationId, offsetMs) => {
      await flushPendingBatches()
      if (closed) throw new Error('The call ended before handing off.')
      if (socket?.readyState !== WebSocket.OPEN) {
        await openSocket()
      }
      return new Promise<VoiceStreamDelegationResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingDelegations.delete(delegationId)
          reject(new Error('Delegation timed out waiting for Nessie.'))
        }, DELEGATION_TIMEOUT_MS)
        pendingDelegations.set(delegationId, { resolve, reject, timer })
        const sent = transmit({
          type: 'delegation.request',
          delegationId,
          ...(offsetMs !== undefined ? { offsetMs } : {}),
        })
        if (!sent) {
          clearTimeout(timer)
          pendingDelegations.delete(delegationId)
          reject(new Error('Nessie call control socket is disconnected.'))
        }
      })
    },

    requestTool: (input) => {
      if (closed || socket?.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('Nessie call control socket is not connected.'))
      }
      return new Promise<VoiceStreamToolResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingTools.delete(input.providerCallId)
          reject(new Error('Tool request timed out.'))
        }, TOOL_CALL_TIMEOUT_MS)
        pendingTools.set(input.providerCallId, { resolve, reject, timer })
        const sent = transmit({
          type: 'tool.request',
          providerCallId: input.providerCallId,
          name: input.name,
          args: input.args,
        })
        if (!sent) {
          clearTimeout(timer)
          pendingTools.delete(input.providerCallId)
          reject(new Error('Nessie call control socket is disconnected.'))
        }
      })
    },

    reportUsage: (input) => {
      transmit({ type: 'usage.report', ...input })
    },

    sendCallEnd: (durationMs) => {
      transmit({ type: 'call.end', durationMs })
    },

    endForCredits: () => { endedFor = 'credits_exhausted' },

    close: () => {
      if (closed) return
      closed = true
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      resolveBatchWaiters(nextBatchNumber, false)
      for (const entry of pendingDelegations.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('Call ended.'))
      }
      pendingDelegations.clear()
      for (const entry of pendingTools.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('Call ended.'))
      }
      pendingTools.clear()
      const closing = socket
      socket = null
      try { closing?.close() } catch { /* ignore */ }
    },
  }
}
