import assert from 'node:assert/strict'
import test from 'node:test'
import { DictationSegments } from '../../../native/dictation/transcription'
import type { DictationRequest, DictationStatus } from '../../../native/dictation/contract'
import { dictationFailure, NativeChatDictation, type ChatDictationEvent } from './native-chat-dictation'

const ready: DictationStatus = {
  phase: 'ready', downloadedBytes: 1, totalBytes: 1, enabled: true, error: null, serviceUrl: null,
}
/** Base64 for `samples` 16-bit samples. */
const pcm = (samples: number) => Buffer.alloc(samples * 2).toString('base64')

const harness = (status: DictationStatus = ready) => {
  const replies: Array<{ id: string; value: Record<string, unknown> }> = []
  const events: ChatDictationEvent[] = []
  const requests: DictationRequest[] = []
  let current = status, foreground = true, cancels = 0
  let startRecording: () => Promise<void> = async () => undefined
  let stopRecording: () => Promise<{ tail: string; segments: number }> = async () => ({ tail: pcm(16000), segments: 0 })
  let recognize: (request: DictationRequest) => Promise<unknown> = async (request) => {
    if (request.action === 'status') return { ...current }
    if (request.action === 'transcribeSegment') return { text: 'segment' }
    if (request.action === 'beginTranscription') return { session: '7' }
    if (request.action === 'transcribe') return { transcript: [request.prefix, request.audioBase64 ? 'tail' : ''].filter(Boolean).join(' ') }
    return {}
  }
  const uploads: Array<[string, number]> = []
  const dictation = new NativeChatDictation({
    teamSegment: async (id, audio) => {
      uploads.push([id, audio.length])
      return uploads.length === 1 ? 'team' : 'tail'
    },
    microphone: {
      startRecording: () => startRecording(), stopRecording: () => stopRecording(),
      cancelRecording: async () => { cancels += 1 },
    },
    local: (request) => { requests.push(request); return recognize(request) },
    foreground: () => foreground,
    segments: () => new DictationSegments((request) => { requests.push(request); return recognize(request) }),
    reply: (id, value) => replies.push({ id, value }),
    event: (value) => events.push(value),
  })
  const send = (command: 'status' | 'setup' | 'start' | 'startTeam' | 'stop' | 'cancel', id: string = command) =>
    dictation.handle({ id, command })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  return {
    dictation, replies, events, requests, send, settle, uploads, cancels: () => cancels,
    status: (value: DictationStatus) => { current = value },
    background: () => { foreground = false },
    microphone: (start: typeof startRecording, stop?: typeof stopRecording) => {
      startRecording = start
      if (stop) stopRecording = stop
    },
    recognize: (value: typeof recognize) => { recognize = value },
  }
}

test('status reports only the phase and the saved choice', async () => {
  const h = harness({ ...ready, enabled: false, phase: 'downloading', downloadedBytes: 0 })
  await h.send('status')
  assert.deepEqual(h.replies, [{ id: 'status', value: { phase: 'downloading', enabled: false } }])
})

test('a recording is not started while the model is missing or the saved choice is off', async () => {
  for (const status of [{ ...ready, phase: 'missing' as const }, { ...ready, enabled: false }]) {
    const h = harness(status)
    await h.send('start')
    assert.deepEqual(h.replies[0]?.value, { error: 'not_ready' })
  }
})

test('setup opens the shared dictation setup and never the microphone', async () => {
  const h = harness({ ...ready, phase: 'missing' })
  await h.send('setup')
  assert.deepEqual(h.requests, [{ action: 'open' }])
  assert.deepEqual(h.replies[0]?.value, {})
})

test('Stop completes one core session with the segments and the tail, and the text arrives as an event', async () => {
  const h = harness()
  await h.send('start')
  h.dictation.segment({ audioBase64: pcm(16000), index: 0 })
  await h.send('stop')
  assert.deepEqual(h.replies.map((reply) => reply.value), [{}, {}])
  await h.settle()
  assert.deepEqual(h.events, [{ type: 'finished', text: 'segment tail' }])
  const actions = h.requests.map((request) => request.action)
  assert.deepEqual(actions.filter((action) => action !== 'status'),
    ['transcribeSegment', 'beginTranscription', 'transcribe', 'cancelTranscription'])
})

test('team recording keeps its capture ID across segments and skips the local recognizer', async () => {
  const h = harness({ ...ready, enabled: false })
  h.microphone(async () => undefined, async () => ({ tail: pcm(16000), segments: 1 }))
  await h.send('startTeam', 'one-composer')
  h.dictation.segment({ audioBase64: pcm(32000), index: 0 })
  await h.send('stop')
  await h.settle()
  assert.deepEqual(h.uploads, [['one-composer', pcm(32000).length], ['one-composer', pcm(16000).length]])
  assert.deepEqual(h.events, [{ type: 'finished', text: 'team tail' }])
  assert.deepEqual(h.requests, [])
  await h.send('start')
  assert.equal(h.replies.at(-1)?.value.error, 'not_ready')
})

test('cancelling team dictation never submits the open segment or inserts a transcript', async () => {
  const h = harness()
  await h.send('startTeam')
  await h.send('cancel')
  await h.send('stop')
  await h.settle()
  assert.deepEqual(h.uploads, [])
  assert.deepEqual(h.events, [])
})

test('a second Stop while recognition is running does not finish twice', async () => {
  const h = harness()
  await h.send('start')
  await h.send('stop', 'one')
  await h.send('stop', 'two')
  await h.settle()
  assert.equal(h.events.filter((event) => event.type === 'finished').length, 1)
  assert.deepEqual(h.replies.filter((reply) => reply.id === 'two')[0]?.value, {})
})

test('Cancel drops the recording and the transcript is never delivered', async () => {
  const h = harness()
  await h.send('start')
  let release!: () => void
  h.recognize(async (request) => {
    if (request.action === 'status') return { ...ready }
    if (request.action === 'beginTranscription') await new Promise<void>((resolve) => { release = resolve })
    return { session: '7', transcript: 'late' }
  })
  await h.send('stop')
  await h.settle()
  await h.send('cancel')
  release()
  await h.settle()
  assert.deepEqual(h.events, [])
  assert.ok(h.cancels() >= 1)
})

test('a permission refusal and an unavailable microphone are reported as such', async () => {
  const refused = harness()
  refused.microphone(async () => { throw new Error('Microphone permission required') })
  await refused.send('start')
  assert.deepEqual(refused.replies[0]?.value, { error: 'permission' })
  const busy = harness()
  busy.microphone(async () => { throw new Error('Recording is unavailable') })
  await busy.send('start')
  assert.deepEqual(busy.replies[0]?.value, { error: 'unavailable' })
})

test('returning to the background before the microphone opens starts nothing', async () => {
  const h = harness()
  h.background()
  await h.send('start')
  assert.deepEqual(h.replies[0]?.value, { error: 'background' })
})

test('an interruption ends the recording, keeps no audio and tells the composer once', async () => {
  const h = harness()
  await h.send('start')
  h.dictation.interrupted()
  await h.settle()
  h.dictation.interrupted()
  await h.settle()
  assert.deepEqual(h.events, [{ type: 'failed', code: 'interrupted' }])
  assert.ok(h.cancels() >= 1)
})

test('a recognizer that falls behind ends the recording instead of dropping audio', async () => {
  const h = harness()
  h.recognize(async (request) => {
    if (request.action === 'status') return { ...ready }
    return new Promise(() => undefined)
  })
  await h.send('start')
  for (let index = 0; index < 4; index += 1) h.dictation.segment({ audioBase64: pcm(16000), index })
  await h.settle()
  assert.deepEqual(h.events, [{ type: 'failed', code: 'busy' }])
})

test('the hour limit finishes like a Stop and delivers once', async () => {
  const h = harness()
  await h.send('start')
  h.dictation.limit()
  await h.send('stop')
  await h.settle()
  assert.equal(h.events.filter((event) => event.type === 'finished').length, 1)
})

test('recognition failure at Stop is reported without text', async () => {
  const h = harness()
  await h.send('start')
  h.recognize(async (request) => {
    if (request.action === 'status') return { ...ready }
    throw new Error('not_ready')
  })
  await h.send('stop')
  await h.settle()
  assert.deepEqual(h.events, [{ type: 'failed', code: 'not_ready' }])
})

test('failure codes name what the person can fix', () => {
  assert.equal(dictationFailure(new Error('Microphone permission required')), 'permission')
  assert.equal(dictationFailure(new Error('busy')), 'busy')
  assert.equal(dictationFailure(new Error('timeout')), 'failed')
  assert.equal(dictationFailure('cancelled'), 'cancelled')
})
