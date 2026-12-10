import type { WebSocket } from '@fastify/websocket'
import type { PhoneAudioConversation } from './twilio-media-socket.js'
import { AssistantTelephoneText } from './phone-call-transcript.js'
import { createTelephoneAudioTurns } from './telephone-audio-turns.js'
import { LEDGER_SESSION_MAX_SECONDS, successorTelephoneSession, telephoneSessionFrame,
  type TelephoneHistoryItem, type TelephoneSession } from './ledger-telephone-session.js'
import { TELEPHONE_FAREWELL_LEAD_MS, TELEPHONE_WARNING_LEAD_MS, telephoneFarewellInstructions,
  telephoneWarningBeeps, type TelephoneCallEnding } from './telephone-call-ending.js'

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A session is replaced this long before Ledger would end it, so a reply is never cut off. */
const SESSION_ROTATE_LEAD_MS = 60_000

/** Ledger owns provider admission, immutable usage receipts and paid bounds.
 * This bridge owns acoustic turn detection and actual PSTN playback cursors.
 * Caller authority is exclusively the supplied tool executor, never the payer.
 * A call spans as many Ledger sessions as it needs: a session is replaced when
 * its responses are spent or its lifetime nears its end. Only the call's funded
 * end stops it, after three warning beeps and a goodbye the model speaks.
 */
export const createLedgerTelephoneBridge = (input: {
  requireOccurrence: () => Promise<unknown>
  openSocket: () => Promise<WebSocket>; session: TelephoneSession
  /** When the call's prepaid time runs out, and why it cannot be extended. */
  ending: { at: number; reason: TelephoneCallEnding }
  sendAudio: (audio: Buffer) => void; clearAudio: () => void; markAudio: (name: string) => void
  executeTool: (name: string, args: unknown, callId: string) => Promise<string>
  onAssistantText?: (text: AssistantTelephoneText) => Promise<void>
  onClosed: (receipt: 'recorded' | 'held', endedFor: TelephoneCallEnding | null) => Promise<void>
}): Promise<PhoneAudioConversation> => new Promise((resolve, reject) => {
  const { session, ending } = input
  const turns = createTelephoneAudioTurns()
  let phase: 'opening' | 'idle' | 'response' | 'tools' | 'rotating' | 'closing' | 'closed' = 'opening'
  const lifetime = () => Math.max(1, Math.min(LEDGER_SESSION_MAX_SECONDS, Math.ceil((ending.at - Date.now()) / 1000)))
  const spoken: TelephoneHistoryItem[] = []
  let socket: WebSocket | null = null
  let current: TelephoneSession = { ...session, maxDurationSeconds: lifetime() }
  let segment = 1
  let remaining = current.maxResponses
  let sessionEndsAt = Number.POSITIVE_INFINITY
  let warning: 'waiting' | 'due' | 'played' = 'waiting'
  let farewell: 'waiting' | 'due' | 'opening' | 'speaking' = 'waiting'
  let endedFor: TelephoneCallEnding | null = null
  let audioItem = ''
  let outputBytes = 0
  let playedBytes = 0
  let markSequence = 0
  let interrupted = false
  let pendingTurn: Buffer | null = null
  let continuation = false
  let pendingTool: Array<{ name: string; args: unknown; raw: string; callId: string }> = []
  const marks = new Map<string, number>()
  const toolIds = new Set<string>()
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let admissionTimer: ReturnType<typeof setTimeout> | undefined
  let ageTimer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  let queued = 0
  const send = (value: unknown) => {
    if (socket?.readyState !== 1 || socket.bufferedAmount > 128_000) throw new Error('Telephone Ledger congestion')
    socket.send(JSON.stringify(value))
  }
  const finish = async (receipt: 'recorded' | 'held') => {
    if (phase === 'closed') return
    phase = 'closed'
    for (const timer of [admissionTimer, deadline, closeTimer, ageTimer, warningTimer, farewellTimer]) {
      clearTimeout(timer)
    }
    socket?.close(1000, 'Telephone session ended')
    reject(new Error('Telephone Ledger session unavailable'))
    await input.onClosed(receipt, endedFor)
  }
  const fail = () => { void finish('held').catch(() => undefined) }
  const playing = () => !interrupted && outputBytes > playedBytes
  // The last session of the call is meant to run to the funded end; only earlier ones age out.
  const aged = () => sessionEndsAt + 1_000 < ending.at && Date.now() >= sessionEndsAt - SESSION_ROTATE_LEAD_MS
  const requestResponse = (audio?: Buffer) => {
    if (phase !== 'idle' || remaining <= 0) throw new Error('Telephone response unavailable')
    if (audio) {
      for (let offset = 0; offset < audio.length; offset += 8000) {
        send({ type: 'audio.append', audio: audio.subarray(offset, offset + 8000).toString('base64') })
      }
    }
    audioItem = ''; outputBytes = 0; playedBytes = 0; marks.clear(); interrupted = false
    phase = 'response'
    send({ type: 'response.create' })
  }
  const interrupt = () => {
    if (!audioItem || !playing()) return
    send({ type: 'response.interrupt', itemId: audioItem, audioEndMs: Math.floor(playedBytes / 8) })
    interrupted = true; marks.clear(); input.clearAudio()
  }
  /** The beeps wait for the agent to finish its sentence, so they are heard rather than cleared. */
  const warn = () => {
    if (warning !== 'due' || playing() || phase === 'closed' || phase === 'closing') return
    warning = 'played'
    const beeps = telephoneWarningBeeps()
    for (let offset = 0; offset < beeps.length; offset += 1600) input.sendAudio(beeps.subarray(offset, offset + 1600))
  }
  const rotate = () => {
    // Settle the spent session before the successor reserves its own hold.
    phase = 'rotating'; send({ type: 'session.end' }); closeTimer = setTimeout(openSuccessor, 5000)
  }
  const resume = () => {
    warn()
    if (phase !== 'idle' || playing()) return
    // The goodbye has been spoken and heard: end the call.
    if (farewell === 'speaking') { void close().catch(fail); return }
    if (farewell === 'due') { rotate(); return }
    const waiting = Boolean(pendingTurn) || continuation
    if (!waiting && !aged()) return
    if (!remaining || aged()) { rotate(); return }
    const next = pendingTurn; pendingTurn = null; continuation = false
    requestResponse(next ?? undefined)
  }
  const openSuccessor = () => {
    if (phase !== 'rotating') return
    clearTimeout(closeTimer)
    const spent = socket
    socket = null
    spent?.close(1000, 'Telephone session replaced')
    const goodbye = farewell === 'due'
    if (goodbye) farewell = 'opening'
    current = successorTelephoneSession({ first: session, spoken, segment: ++segment, maxDurationSeconds: lifetime(),
      ...(goodbye ? { farewell: telephoneFarewellInstructions(ending.reason) } : {}) })
    remaining = current.maxResponses
    audioItem = ''; outputBytes = 0; playedBytes = 0; marks.clear(); interrupted = false
    phase = 'opening'
    void connect().catch(fail)
  }
  const close = async () => {
    if (phase === 'closed' || phase === 'closing') return
    // A rotating session has already been asked to end; wait for its receipt.
    if (phase === 'idle' || phase === 'rotating') {
      if (phase === 'idle') send({ type: 'session.end' })
      phase = 'closing'; clearTimeout(closeTimer); closeTimer = setTimeout(fail, 5000)
    }
    else await finish('held')
  }
  const conversation: PhoneAudioConversation = {
    close,
    receive: async ({ audio, event, sequenceGap }) => {
      if (phase === 'closed' || phase === 'closing') throw new Error('Telephone session ended')
      if (sequenceGap > 50) throw new Error('Telephone audio gap exceeded limit')
      if (event.event === 'mark') {
        const cursor = marks.get(event.mark.name)
        if (cursor !== undefined && !interrupted) playedBytes = Math.max(playedBytes, cursor)
        marks.delete(event.mark.name)
        resume()
      }
      if (!audio) return
      const result = turns.push(audio)
      if (result.started && !interrupted && farewell !== 'speaking') interrupt()
      // The caller cannot talk over the goodbye; nothing they say now is answered.
      if (!result.turn || farewell !== 'waiting') return
      // Whatever the caller says before the agent can answer joins the waiting turn.
      pendingTurn = pendingTurn ? Buffer.concat([pendingTurn, result.turn]) : result.turn
      resume()
    },
  }
  const deadline = setTimeout(() => {
    endedFor = ending.reason
    void close().catch(fail)
  }, ending.at - Date.now())
  const warningTimer = setTimeout(() => {
    if (warning === 'waiting') warning = 'due'
    warn()
  }, ending.at - TELEPHONE_WARNING_LEAD_MS - Date.now())
  // The goodbye must be heard before the line drops, so it cuts off whatever the agent was saying.
  const farewellTimer = setTimeout(() => {
    if (phase === 'closed' || phase === 'closing' || farewell !== 'waiting') return
    farewell = 'due'; endedFor = ending.reason; pendingTurn = null; continuation = false
    try { interrupt(); resume() } catch { fail() }
  }, ending.at - TELEPHONE_FAREWELL_LEAD_MS - Date.now())
  const lost = () => {
    if (phase === 'rotating') openSuccessor()
    else fail()
  }
  const receiveLedger = (raw: { toString: () => string }, binary: boolean) => {
    if (binary || ++queued > 64 || raw.toString().length > 1_000_000) { fail(); return }
    queue = queue.then(async () => {
      if (phase === 'closed') return
      const event: unknown = JSON.parse(raw.toString())
      if (!object(event)) throw new Error('Invalid Ledger event')
      if (event.type === 'ledger.session.ready') {
        if (phase !== 'opening' || event.format !== 'audio/pcmu'
          || event.maxResponses !== current.maxResponses) throw new Error('Invalid Ledger admission')
        clearTimeout(admissionTimer); clearTimeout(ageTimer); phase = 'idle'
        sessionEndsAt = Date.now() + current.maxDurationSeconds * 1000
        if (sessionEndsAt + 1_000 < ending.at) {
          ageTimer = setTimeout(resume, sessionEndsAt - SESSION_ROTATE_LEAD_MS - Date.now())
        }
        if (farewell === 'opening') {
          // The goodbye session speaks first, without waiting for the caller.
          farewell = 'speaking'; pendingTurn = null; continuation = false
          requestResponse()
        } else if (segment > 1) resume()
        // Only the first session opens the call; a successor answers what is waiting.
        else { resolve(conversation); requestResponse() }
      } else if (event.type === 'ledger.response.finished') {
        if (phase !== 'response' || !Number.isInteger(event.remainingResponses)
          || Number(event.remainingResponses) !== remaining - 1) throw new Error('Invalid Ledger response receipt')
        remaining = Number(event.remainingResponses); phase = 'tools'
        // A goodbye never starts work, so a tool it asks for is not run.
        const tools = farewell === 'speaking' ? [] : pendingTool
        pendingTool = []
        for (const tool of tools) {
          await input.requireOccurrence()
          const output = await input.executeTool(tool.name, tool.args, tool.callId)
          if (output.length > 60_000) throw new Error('Telephone tool result too large')
          send({ type: 'tool.result', callId: tool.callId, output })
          spoken.push({ type: 'function_call', call_id: tool.callId, name: tool.name, arguments: tool.raw },
            { type: 'function_call_output', call_id: tool.callId, output })
        }
        phase = 'idle'
        continuation = tools.length > 0 && farewell === 'waiting'
        resume()
      } else if (event.type === 'response.output_audio.delta') {
        if (phase !== 'response' || typeof event.item_id !== 'string' || typeof event.delta !== 'string'
          || event.delta.length > 512_000) throw new Error('Invalid Ledger audio')
        if (interrupted) return
        if (audioItem && audioItem !== event.item_id) throw new Error('Multiple telephone audio items')
        audioItem = event.item_id
        const audio = Buffer.from(event.delta, 'base64')
        if (!audio.length || audio.toString('base64') !== event.delta) throw new Error('Invalid PCMU')
        for (let offset = 0; offset < audio.length; offset += 1600) {
          const frame = audio.subarray(offset, offset + 1600)
          outputBytes += frame.length
          if (outputBytes - playedBytes > 128_000) throw new Error('Telephone playback queue full')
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
        pendingTool.push({ name: event.name, callId: event.call_id, raw: event.arguments,
          args: JSON.parse(event.arguments) as unknown })
      } else if (event.type === 'response.output_audio_transcript.done') {
        const text = AssistantTelephoneText.parse({ itemId: event.item_id,
          contentIndex: event.content_index, text: event.transcript })
        spoken.push({ role: 'assistant', text: text.text })
        await input.onAssistantText?.(text)
      } else if (event.type === 'ledger.session.finished') {
        if (event.receipt !== 'recorded' && event.receipt !== 'held') throw new Error('Invalid final receipt')
        if (phase === 'rotating') openSuccessor()
        else await finish(event.receipt)
      } else if (event.type === 'ledger.session.failed' || event.type === 'error') lost()
    }).catch(fail).finally(() => { queued -= 1 })
  }
  const socketClosed = () => phase === 'closed'
  const connect = async () => {
    admissionTimer = setTimeout(fail, 15_000)
    await input.requireOccurrence()
    if (phase !== 'opening') return
    const next = await input.openSocket()
    // Listeners follow the live session only; a replaced socket is ignored.
    next.on('open', () => {
      if (socket !== next) return
      try { send(telephoneSessionFrame(current)) } catch { fail() }
    })
    next.on('error', () => { if (socket === next) lost() })
    next.on('close', () => { if (socket === next && phase !== 'closed') lost() })
    next.on('message', (raw, binary) => { if (socket === next) receiveLedger(raw, binary) })
    if (socketClosed()) next.close()
    else socket = next
  }
  void connect().catch(fail)
})
