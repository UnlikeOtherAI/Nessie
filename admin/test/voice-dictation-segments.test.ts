import assert from 'node:assert/strict'
import test from 'node:test'

import {
  VOICE_SEGMENT_MAX_SAMPLES,
  VOICE_SEGMENT_MIN_SAMPLES,
  VOICE_SEGMENT_SILENCE_SAMPLES,
  VOICE_SEGMENT_SPLIT_SEARCH_SAMPLES,
  VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES,
  quietestSplit,
  VoiceSegmenter,
} from '../src/components/features/channels/voice-dictation-segmenter.js'
import { CloudDictationSegments } from '../src/facades/voice/cloud-dictation.js'
import { DictationSegments } from '../../native/dictation/transcription.js'

const speech = (samples: number) => new Int16Array(samples).fill(4_000)
const silence = (samples: number) => new Int16Array(samples).fill(100)

test('speech without a pause splits at 30 seconds in its quietest moment of the last 5 seconds', () => {
  const segmenter = new VoiceSegmenter()
  // A softer 100 ms dip at 27 s (still louder than near-silence, so no pause closes it).
  const recording = speech(VOICE_SEGMENT_MAX_SAMPLES + 50)
  const dipStart = 27 * 16_000
  recording.fill(1_000, dipStart, dipStart + 1_600)
  recording.fill(600, dipStart + 800, dipStart + 800 + VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES)
  // A quieter moment before the last 5 s is out of the search range.
  recording.fill(400, 20 * 16_000, 20 * 16_000 + 1_000)
  const closed = segmenter.push(recording)
  assert.equal(closed.length, 1)
  assert.equal(closed[0]?.length, dipStart + 800 + VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2)
  // Everything after the split carries into the next segment.
  const rest = segmenter.take()
  assert.equal((closed[0]?.length ?? 0) + rest.length, recording.length)
  assert.deepEqual(Array.from(rest.slice(0, 4)), [600, 600, 600, 600])
})

test('a uniformly loud segment splits at the latest window and keeps every sample', () => {
  const segmenter = new VoiceSegmenter()
  const closed = [...segmenter.push(speech(VOICE_SEGMENT_MAX_SAMPLES - 1)), ...segmenter.push(speech(3))]
  assert.equal(closed.length, 1)
  assert.equal(closed[0]?.length, VOICE_SEGMENT_MAX_SAMPLES - VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2)
  assert.equal(segmenter.take().length, VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2 + 2)
})

test('a pause that runs across a split keeps counting in the carried samples', () => {
  const segmenter = new VoiceSegmenter()
  const recording = speech(VOICE_SEGMENT_MAX_SAMPLES)
  // 7999 near-silent samples end the segment: no pause yet, so it splits inside them.
  recording.fill(0, VOICE_SEGMENT_MAX_SAMPLES - (VOICE_SEGMENT_SILENCE_SAMPLES - 1))
  const closed = segmenter.push(recording)
  assert.equal(closed.length, 1)
  assert.equal(closed[0]?.length, VOICE_SEGMENT_MAX_SAMPLES - VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2)
  // The carried 160 silent samples count, but the next segment is under 15 s, so it stays open.
  assert.deepEqual(segmenter.push(silence(VOICE_SEGMENT_SILENCE_SAMPLES)), [])
  assert.equal(segmenter.take().length, VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2 + VOICE_SEGMENT_SILENCE_SAMPLES)
})

test('the quietest split searches only the last 5 seconds and prefers the latest tie', () => {
  const segment = speech(VOICE_SEGMENT_MAX_SAMPLES)
  segment.fill(0, 0, 16_000)
  assert.equal(quietestSplit(segment), VOICE_SEGMENT_MAX_SAMPLES - VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES / 2)
  const searchStart = VOICE_SEGMENT_MAX_SAMPLES - VOICE_SEGMENT_SPLIT_SEARCH_SAMPLES
  segment.fill(10, searchStart, searchStart + 320)
  segment.fill(10, 28 * 16_000, 28 * 16_000 + 320)
  assert.equal(quietestSplit(segment), 28 * 16_000 + 160)
})

test('half a second of near-silence closes a segment only after 15 seconds', () => {
  const early = new VoiceSegmenter()
  assert.deepEqual(early.push(speech(5 * 16_000)), [])
  assert.deepEqual(early.push(silence(VOICE_SEGMENT_SILENCE_SAMPLES * 2)), [])

  const segmenter = new VoiceSegmenter()
  assert.deepEqual(segmenter.push(speech(VOICE_SEGMENT_MIN_SAMPLES)), [])
  // Loud samples interrupt the run; the count restarts.
  assert.deepEqual(segmenter.push(silence(VOICE_SEGMENT_SILENCE_SAMPLES - 1)), [])
  assert.deepEqual(segmenter.push(speech(1)), [])
  const closed = segmenter.push(silence(VOICE_SEGMENT_SILENCE_SAMPLES + 10))
  assert.equal(closed.length, 1)
  assert.equal(closed[0]?.length, VOICE_SEGMENT_MIN_SAMPLES + 2 * VOICE_SEGMENT_SILENCE_SAMPLES)
  assert.equal(segmenter.take().length, 10)
})

test('the threshold is 1 % of full scale and negative samples count by magnitude', () => {
  const segmenter = new VoiceSegmenter()
  segmenter.push(speech(VOICE_SEGMENT_MIN_SAMPLES))
  assert.deepEqual(segmenter.push(new Int16Array(VOICE_SEGMENT_SILENCE_SAMPLES).fill(-328)), [])
  assert.equal(segmenter.push(new Int16Array(VOICE_SEGMENT_SILENCE_SAMPLES).fill(-327)).length, 1)
})

test('a long recording keeps every sample across segments and the tail', () => {
  const segmenter = new VoiceSegmenter()
  let total = 0
  let segments = 0
  for (let index = 0; index < 400; index += 1) {
    // Speech with irregular soft moments and occasional pauses.
    const frame = speech(4_000 + index).map((sample, offset) => (offset + index * 37) % 911 < 40 ? 500 : sample)
    if (index % 97 === 0) frame.fill(0)
    for (const segment of segmenter.push(frame)) {
      assert.ok(segment.length <= VOICE_SEGMENT_MAX_SAMPLES)
      total += segment.length
      segments += 1
    }
  }
  assert.ok(segments >= 3)
  total += segmenter.take().length
  assert.equal(total, Array.from({ length: 400 }, (_, index) => 4_000 + index).reduce((a, b) => a + b, 0))
})

test('cloud segments are recognized one at a time, in order, and joined with the tail once', async () => {
  const calls: string[] = []
  let active = 0
  const cloud = new CloudDictationSegments(async (audio) => {
    active += 1
    assert.equal(active, 1)
    calls.push(audio)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active -= 1
    return { transcript: ` text-${audio} ` }
  })
  cloud.add('a')
  cloud.add('b')
  const result = await cloud.finish('tail', new AbortController().signal)
  assert.deepEqual(calls, ['a', 'b', 'tail'])
  assert.equal(result.transcript, 'text-a text-b text-tail')
})

test('cloud dictation fails instead of dropping audio when recognition falls behind or fails', async () => {
  const stalled = new CloudDictationSegments(() => new Promise(() => undefined))
  stalled.add('a')
  stalled.add('b')
  assert.throws(() => stalled.add('c'), /busy/u)
  assert.equal(stalled.failed, true)

  const failing = new CloudDictationSegments(async () => { throw new Error('ledger') })
  failing.add('a')
  await assert.rejects(failing.finish('tail', new AbortController().signal), /ledger/u)
})

test('cancelling cloud dictation aborts the in-flight request and skips the queue', async () => {
  const seen: string[] = []
  const cloud = new CloudDictationSegments((audio, signal) => new Promise((resolve, reject) => {
    seen.push(audio)
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  }))
  cloud.add('a')
  cloud.add('b')
  const controller = new AbortController()
  const finishing = cloud.finish('tail', controller.signal)
  await new Promise((resolve) => setTimeout(resolve, 0))
  controller.abort()
  await assert.rejects(finishing, /cancelled/u)
  assert.deepEqual(seen, ['a'])
})

test('local segments that fall behind fail the whole dictation', async () => {
  const requests: string[] = []
  const local = new DictationSegments(async (request) => {
    requests.push(request.action)
    if (request.action === 'transcribeSegment') return new Promise(() => undefined)
    return {}
  })
  local.add('AAAA')
  local.add('AAAA')
  assert.throws(() => local.add('AAAA'), /busy/u)
  assert.equal(local.failed, true)
})

test('local finish completes one core session with the segments as prefix', async () => {
  const requests: Array<Record<string, unknown>> = []
  const local = new DictationSegments(async (request) => {
    requests.push({ ...request })
    if (request.action === 'transcribeSegment') return { text: request.audioBase64 === 'AAA=' ? 'one' : 'two' }
    if (request.action === 'beginTranscription') return { session: 's1' }
    if (request.action === 'transcribe') return { transcript: `${request.prefix} three` }
    return {}
  })
  local.add('AAA=')
  local.add('AAAAAA==')
  const result = await local.finish('AAA=', new AbortController().signal)
  assert.equal(result.transcript, 'one two three')
  const begin = requests.find((request) => request.action === 'beginTranscription')
  assert.equal(begin?.sampleCount, 1 + 2 + 1)
  assert.equal(requests.filter((request) => request.action === 'transcribe').length, 1)
})
