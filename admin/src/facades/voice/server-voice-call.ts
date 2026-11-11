import {
  ServerVoiceServerFrameSchema,
  type ServerVoiceClientFrame,
  type ServerVoiceServerFrame,
  type ServerVoiceSession,
  type VoiceTranscriptLine,
} from '@nessie/schemas'

import { getBaseUrl } from '../../lib/api-client'
import { isCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { createVoicePlayback, startVoiceCapture, type VoiceCapture, type VoicePlayback } from './voice-audio'
import { collectTranscript } from './voice-transcript-collector'
import type { VoiceCallState } from './voice-call-state'

/**
 * The browser half of a call whose audio runs through Nessie (a Grok voice).
 *
 * The page holds no provider credential: it streams its microphone as 24 kHz
 * PCM to `/api/voice/sessions/:id/media` with its own sign-in, plays the
 * agent's speech as it arrives, and reports each `mark` once the audio before
 * it has finished playing — the cursor an interruption cuts the agent's
 * context to. Nessie detects the person's turns, runs tools and writes the
 * call's record when it ends, so this side keeps only the agent's lines for
 * display. The person's own words are not transcribed on these calls.
 */

/** How long hanging up waits for Nessie to settle and record the call. */
const END_WAIT_MS = 20_000

export type ServerVoiceCall = {
  end: () => Promise<{ outcome: 'recorded' | 'held' | 'failed' | null; lines: VoiceTranscriptLine[] }>
  setMuted: (muted: boolean) => void
  dispose: () => void
}

const mediaUrl = (voiceSessionId: string, token: string): string => {
  const base = getBaseUrl()
  const url = base ? new URL(base) : new URL(window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = `/api/voice/sessions/${voiceSessionId}/media`
  url.search = ''
  url.hash = ''
  url.searchParams.set('token', token)
  return url.toString()
}

export const startServerVoiceCall = async (input: {
  session: ServerVoiceSession
  token: string
  context: TeamContentContext
  publish: (patch: Partial<VoiceCallState>) => void
  /** The call ended without the person hanging up: a limit, lost access or a failure. */
  onEndedByServer: (outcome: 'recorded' | 'held' | 'failed') => void
}): Promise<ServerVoiceCall> => {
  const { session, context, publish } = input
  const collector = collectTranscript()
  let playback: VoicePlayback | null = createVoicePlayback()
  let capture: VoiceCapture | null = null
  let live = false
  let hangingUp = false
  let outcome: 'recorded' | 'held' | 'failed' | null = null
  let chunkSequence = 0
  let playing = 0
  const marks = new Map<number, string>()
  const endedWaiters: Array<() => void> = []
  const socket = new WebSocket(mediaUrl(session.voiceSessionId, input.token))
  socket.binaryType = 'arraybuffer'

  const send = (frame: ServerVoiceClientFrame): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame))
  }
  const played = (sequence: number): void => {
    playing = Math.max(0, playing - 1)
    const mark = marks.get(sequence)
    if (mark) { marks.delete(sequence); send({ type: 'played', mark }) }
    if (playing === 0) publish({ assistantSpeaking: false })
  }
  const teardown = async (): Promise<void> => {
    live = false
    const stoppingCapture = capture
    const stoppingPlayback = playback
    capture = null
    playback = null
    if (socket.readyState <= WebSocket.OPEN) socket.close()
    await stoppingCapture?.stop()
    await stoppingPlayback?.stop()
  }
  const settle = (frameOutcome: 'recorded' | 'held' | 'failed'): void => {
    if (outcome) return
    outcome = frameOutcome
    endedWaiters.splice(0).forEach(resolve => resolve())
    if (!hangingUp) {
      void teardown()
      input.onEndedByServer(frameOutcome)
    }
  }
  const handle = (frame: ServerVoiceServerFrame): void => {
    switch (frame.type) {
      case 'ready':
        live = true
        publish({ phase: 'live', startedAt: Date.now() })
        break
      case 'mark':
        // Marks follow the audio they close; one with nothing queued was heard.
        if (playing === 0) send({ type: 'played', mark: frame.mark })
        else marks.set(chunkSequence, frame.mark)
        break
      case 'clear':
        playback?.flush()
        marks.clear()
        playing = 0
        publish({ assistantSpeaking: false })
        break
      case 'assistant_text':
        collector.appendAssistant(frame.text)
        collector.finalise(Date.now())
        publish({ transcript: collector.lines() })
        break
      case 'ended':
        settle(frame.outcome)
        break
    }
  }

  socket.onmessage = (message: MessageEvent<ArrayBuffer | string>) => {
    if (!isCurrentTeamContent(context)) return
    if (typeof message.data !== 'string') {
      const sequence = ++chunkSequence
      playing += 1
      publish({ assistantSpeaking: true })
      playback?.enqueue(new Int16Array(message.data, 0, Math.floor(message.data.byteLength / 2)),
        () => played(sequence))
      return
    }
    const parsed = ServerVoiceServerFrameSchema.safeParse(JSON.parse(message.data))
    if (parsed.success) handle(parsed.data)
  }
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(new Error('Could not reach the voice service.'))
      socket.onclose = () => reject(new Error('The voice connection closed before it opened.'))
    })
    socket.onclose = () => settle(outcome ?? 'failed')
    capture = await startVoiceCapture({
      onFrame: (frame) => {
        if (live && !hangingUp && socket.readyState === WebSocket.OPEN) socket.send(frame)
      },
    }, session.sampleRate)
  } catch (error) {
    hangingUp = true
    await teardown()
    throw error
  }

  return {
    end: async () => {
      hangingUp = true
      await capture?.stop()
      capture = null
      // Before Nessie said ready there is no session to settle; closing ends it.
      if (!outcome && live && socket.readyState === WebSocket.OPEN) {
        send({ type: 'end' })
        await new Promise<void>(resolve => {
          endedWaiters.push(resolve)
          setTimeout(resolve, END_WAIT_MS)
        })
      }
      await teardown()
      return { outcome, lines: collector.lines() }
    },
    setMuted: (muted: boolean) => capture?.setMuted(muted),
    dispose: () => { hangingUp = true; void teardown() },
  }
}
