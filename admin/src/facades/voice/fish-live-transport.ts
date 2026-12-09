import { decode, encode } from '@msgpack/msgpack'
import { findFishLiveVoice } from '@nessie/schemas'

import type { TranscriptCollector } from './voice-transcript-collector'
import type { VoiceCallState } from './voice-call-state'
import type { VoicePlayback } from './voice-audio'

const FISH_SOCKET = 'wss://api.fish.audio/v1/duplex/converse'
const MAX_FRAME = 131_072

export function openFishCall(token: string, deps: {
  voiceName?: string
  playback: VoicePlayback
  transcript: TranscriptCollector
  publish: (state: Partial<VoiceCallState>) => void
  onTranscript: () => void
  onTurn: (text: string, id: string) => Promise<void>
  onFail: (message: string) => void
}) {
  if (!/^ek-fish-[A-Za-z0-9_-]+$/.test(token)) throw new Error('Invalid Fish call credential.')
  const socket = new WebSocket(FISH_SOCKET, ['bearer', token])
  socket.binaryType = 'arraybuffer'
  let live = false
  let closed = false
  const close = () => {
    closed = true
    clearTimeout(timer)
    socket.close()
  }
  const fail = () => {
    if (closed) return
    close()
    deps.onFail('The voice connection ended. Start a new call to reconnect.')
  }
  const timer = setTimeout(fail, 15_000)
  const voice = findFishLiveVoice(deps.voiceName)
  const send = (frame: Record<string, unknown>) => {
    if (closed || socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > MAX_FRAME) { fail(); return }
    socket.send(encode(frame).slice().buffer)
  }
  socket.onopen = () => send({
    type: 'session.start', audio: { encoding: 'pcm_s16le', sample_rate: 16000, output_sample_rate: 24000 },
    ...(voice ? { voice: { reference_id: voice.referenceId } } : {}),
    turns: { interim: true },
  })
  socket.onerror = fail
  socket.onclose = fail
  socket.onmessage = event => {
    if (closed) return
    try {
      if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > MAX_FRAME) return fail()
      const frame = decode(event.data, {
        maxMapLength: 32, maxArrayLength: 32, maxStrLength: MAX_FRAME, maxBinLength: MAX_FRAME,
      }) as Record<string, unknown>
      switch (frame['type']) {
        case 'session.started':
          if (live) return fail()
          clearTimeout(timer)
          live = true
          deps.publish({ phase: 'live', startedAt: Date.now() })
          break
        case 'audio': {
          const bytes = frame['data']
          if (!live || !(bytes instanceof Uint8Array) || bytes.byteLength % 2) return fail()
          deps.playback.enqueue(new Int16Array(bytes.slice().buffer))
          break
        }
        case 'turn.interim':
          if (typeof frame['text'] === 'string') deps.publish({ liveUserText: frame['text'] })
          break
        case 'turn.committed':
          if (frame['kind'] === 'turn' && typeof frame['text'] === 'string' && typeof frame['turn_id'] === 'string') {
            const text = frame['text'].trim()
            if (!live || !text) break
            deps.transcript.replaceUser(text)
            deps.transcript.finaliseUser()
            deps.onTranscript()
            deps.publish({ liveUserText: '', transcript: deps.transcript.lines() })
            void deps.onTurn(text, frame['turn_id']).catch(fail)
          }
          break
        case 'reply.started':
          deps.publish({ assistantSpeaking: true })
          break
        case 'reply.interrupted':
          deps.playback.flush()
          break
        case 'reply.done':
          if (typeof frame['heard_text'] === 'string') deps.transcript.replaceAssistant(frame['heard_text'])
          deps.transcript.finalise(Date.now())
          deps.onTranscript()
          deps.publish({ assistantSpeaking: false, transcript: deps.transcript.lines() })
          break
        case 'error':
          fail()
      }
    } catch {
      fail()
    }
  }
  return {
    close,
    audio: (frame: Int16Array) => {
      if (live) send({ type: 'audio', data: new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength) })
    },
    speak: (text: string) => {
      if (!live || closed) return
      const replyId = crypto.randomUUID()
      // 1,024 Unicode scalars occupy at most 4,096 UTF-8 bytes per message.
      const chars = Array.from(text)
      for (let i = 0; i < chars.length; i += 1024) {
        send({ type: 'reply.text', reply_id: replyId, text: chars.slice(i, i + 1024).join(''), last: i + 1024 >= chars.length })
      }
    },
  }
}
