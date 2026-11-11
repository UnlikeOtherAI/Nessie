import type { WebSocket } from '@fastify/websocket'
import { AssistantTelephoneText } from './phone-call-transcript.js'
import { createTelephoneAudioTurns, PCM16_24K, PCMU_8K } from './telephone-audio-turns.js'

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type TelephoneTool = { type: 'function'; name: string; description: string;
  parameters: Record<string, unknown> }
type SessionBase = {
  sessionId: string; callId: string; model: string; voice: string; instructions: string
  history: Array<{ role: 'user' | 'assistant'; text: string }>; tools: TelephoneTool[]
  maxDurationSeconds: number; maxResponses: number
}
/** The protocol 2 first frame, less its version. OpenAI caps output tokens;
 * xAI bills audio minutes and names the codec instead. */
export type TelephoneSession = SessionBase & ({ provider: 'openai'; maxOutputTokens: number }
  | { provider: 'xai'; format: 'audio/pcmu' | 'audio/pcm' })

/** One input from the caller's side, whatever carries it: audio in the
 * session's codec, or `played`, a mark the far end reports it finished playing. */
export type LedgerVoiceInput = { audio?: Buffer; played?: string; sequenceGap?: number }
export type LedgerVoiceBridge = {
  receive: (input: LedgerVoiceInput) => Promise<void>
  close: () => Promise<void>
}

/** Ledger owns provider admission, immutable usage receipts and paid bounds.
 * This bridge owns acoustic turn detection and actual playback cursors, for a
 * PSTN leg or a device. Caller authority is exclusively the supplied tool
 * executor, never the payer.
 */
export const createLedgerTelephoneBridge = (input: {
  socket: WebSocket; session: TelephoneSession
  sendAudio: (audio: Buffer) => void; clearAudio: () => void; markAudio: (name: string) => void
  executeTool: (name: string, args: unknown, callId: string) => Promise<string>
  onAssistantText?: (text: AssistantTelephoneText) => Promise<void>
  onClosed: (receipt: 'recorded' | 'held') => Promise<void>
}): Promise<LedgerVoiceBridge> => new Promise((resolve, reject) => {
  const { socket, session } = input
  const codec = session.provider === 'xai' && session.format === 'audio/pcm' ? PCM16_24K : PCMU_8K
  // One second of μ-law, or half a second of PCM: both stay under Ledger's frame limit.
  const appendBytes = codec.bytesPerMs * (codec === PCMU_8K ? 1000 : 500)
  const frameBytes = 200 * codec.bytesPerMs
  const playbackLimit = 16_000 * codec.bytesPerMs
  const congestionLimit = 16_000 * codec.bytesPerMs
  // What a person may say while a response or a tool is still running: the
  // detector's own one-turn ceiling, kept as one combined next turn.
  const pendingLimit = 30_000 * codec.bytesPerMs
  const turns = createTelephoneAudioTurns(codec)
  let phase: 'opening' | 'idle' | 'response' | 'tools' | 'closing' | 'closed' = 'opening'
  let remaining = session.maxResponses
  let audioItem = ''
  let outputBytes = 0
  let playedBytes = 0
  let markSequence = 0
  let interrupted = false
  let pendingTurn: Buffer | null = null
  let continuation = false
  let pendingTool: Array<{ name: string; args: unknown; callId: string }> = []
  const marks = new Map<string, number>()
  const toolIds = new Set<string>()
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  let queued = 0
  const send = (value: unknown) => {
    if (socket.readyState !== 1 || socket.bufferedAmount > congestionLimit) throw new Error('Telephone Ledger congestion')
    socket.send(JSON.stringify(value))
  }
  const finish = async (receipt: 'recorded' | 'held') => {
    if (phase === 'closed') return
    phase = 'closed'
    clearTimeout(admissionTimer); clearTimeout(deadline); clearTimeout(closeTimer)
    socket.close(1000, 'Telephone session ended')
    reject(new Error('Telephone Ledger session unavailable'))
    await input.onClosed(receipt)
  }
  const fail = () => { void finish('held').catch(() => undefined) }
  const requestResponse = (audio?: Buffer) => {
    if (phase !== 'idle' || remaining <= 0) throw new Error('Telephone response unavailable')
    if (audio) {
      for (let offset = 0; offset < audio.length; offset += appendBytes) {
        send({ type: 'audio.append', audio: audio.subarray(offset, offset + appendBytes).toString('base64') })
      }
    }
    audioItem = ''; outputBytes = 0; playedBytes = 0; marks.clear(); interrupted = false
    phase = 'response'
    send({ type: 'response.create' })
  }
  const resume = () => {
    if (phase !== 'idle') return
    if (!remaining) {
      if (interrupted || outputBytes <= playedBytes) void close().catch(fail)
      return
    }
    if (!pendingTurn && !continuation) return
    if (!interrupted && outputBytes > playedBytes) return
    const next = pendingTurn; pendingTurn = null; continuation = false
    requestResponse(next ?? undefined)
  }
  const close = async () => {
    if (phase === 'closed' || phase === 'closing') return
    if (phase === 'idle') {
      phase = 'closing'; send({ type: 'session.end' }); closeTimer = setTimeout(fail, 5000)
    }
    else await finish('held')
  }
  const conversation: LedgerVoiceBridge = {
    close,
    receive: async ({ audio, played, sequenceGap = 0 }) => {
      if (phase === 'closed' || phase === 'closing') throw new Error('Telephone session ended')
      if (sequenceGap > 50) throw new Error('Telephone audio gap exceeded limit')
      if (played !== undefined) {
        const cursor = marks.get(played)
        if (cursor !== undefined && !interrupted) playedBytes = Math.max(playedBytes, cursor)
        marks.delete(played)
        resume()
      }
      if (!audio) return
      const result = turns.push(audio)
      if (result.started && audioItem && outputBytes > playedBytes && !interrupted) {
        send({ type: 'response.interrupt', itemId: audioItem, audioEndMs: Math.floor(playedBytes / codec.bytesPerMs) })
        interrupted = true; marks.clear(); input.clearAudio()
      }
      if (!result.turn) return
      // A person who speaks twice while a tool runs is one longer next turn.
      const next = pendingTurn ? Buffer.concat([pendingTurn, result.turn]) : result.turn
      if (next.length > pendingLimit) throw new Error('Telephone input queue full')
      pendingTurn = next
      resume()
    },
  }
  const admissionTimer = setTimeout(fail, 15_000)
  const deadline = setTimeout(() => { void close().catch(fail) }, session.maxDurationSeconds * 1000)
  socket.on('open', () => {
    try { send({ ...session, protocolVersion: '2' }) } catch { fail() }
  })
  socket.on('error', fail)
  socket.on('close', () => { if (phase !== 'closed') fail() })
  socket.on('message', (raw, binary) => {
    if (binary || ++queued > 64 || raw.toString().length > 1_000_000) { fail(); return }
    queue = queue.then(async () => {
      if (phase === 'closed') return
      const event: unknown = JSON.parse(raw.toString())
      if (!object(event)) throw new Error('Invalid Ledger event')
      if (event.type === 'ledger.session.ready') {
        if (phase !== 'opening' || event.format !== codec.format
          || event.maxResponses !== session.maxResponses) throw new Error('Invalid Ledger admission')
        clearTimeout(admissionTimer); phase = 'idle'; resolve(conversation)
        requestResponse()
      } else if (event.type === 'ledger.response.finished') {
        if (phase !== 'response' || !Number.isInteger(event.remainingResponses)
          || Number(event.remainingResponses) !== remaining - 1) throw new Error('Invalid Ledger response receipt')
        remaining = Number(event.remainingResponses); phase = 'tools'
        const tools = pendingTool; pendingTool = []
        for (const tool of tools) {
          const output = await input.executeTool(tool.name, tool.args, tool.callId)
          if (output.length > 60_000) throw new Error('Telephone tool result too large')
          send({ type: 'tool.result', callId: tool.callId, output })
        }
        phase = 'idle'
        continuation = tools.length > 0
        resume()
      } else if (event.type === 'response.output_audio.delta') {
        if (phase !== 'response' || typeof event.item_id !== 'string' || typeof event.delta !== 'string'
          || event.delta.length > 512_000) throw new Error('Invalid Ledger audio')
        if (interrupted) return
        if (audioItem && audioItem !== event.item_id) throw new Error('Multiple telephone audio items')
        audioItem = event.item_id
        const audio = Buffer.from(event.delta, 'base64')
        if (!audio.length || audio.toString('base64') !== event.delta) throw new Error('Invalid audio')
        for (let offset = 0; offset < audio.length; offset += frameBytes) {
          const frame = audio.subarray(offset, offset + frameBytes)
          outputBytes += frame.length
          if (outputBytes - playedBytes > playbackLimit) throw new Error('Telephone playback queue full')
          input.sendAudio(frame)
          const mark = `ledger-${++markSequence}`
          marks.set(mark, outputBytes); input.markAudio(mark)
        }
      } else if (event.type === 'response.function_call_arguments.done') {
        if (phase !== 'response' || typeof event.name !== 'string' || typeof event.call_id !== 'string'
          || typeof event.arguments !== 'string' || event.arguments.length > 60_000
          || toolIds.has(event.call_id) || pendingTool.length >= 8
          || !session.tools.some(tool => tool.name === event.name)) throw new Error('Unadmitted telephone tool')
        toolIds.add(event.call_id)
        pendingTool.push({ name: event.name, callId: event.call_id, args: JSON.parse(event.arguments) as unknown })
      } else if (event.type === 'response.output_audio_transcript.done') {
        const text = AssistantTelephoneText.parse({ itemId: event.item_id,
          contentIndex: event.content_index, text: event.transcript })
        await input.onAssistantText?.(text)
      } else if (event.type === 'ledger.session.finished') {
        if (event.receipt !== 'recorded' && event.receipt !== 'held') throw new Error('Invalid final receipt')
        await finish(event.receipt)
      } else if (event.type === 'ledger.session.failed' || event.type === 'error') fail()
    }).catch(fail).finally(() => { queued -= 1 })
  })
})
