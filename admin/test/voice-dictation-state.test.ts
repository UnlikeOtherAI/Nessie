import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appendBoundedVoiceFrame,
  VOICE_DICTATION_MAX_SAMPLES,
  voiceDictationBlocksSubmit,
  voiceDictationElapsed,
} from '../src/components/features/channels/voice-dictation-state.js'

test('dictation blocks every submission path while recording or transcribing', () => {
  assert.equal(voiceDictationBlocksSubmit('idle'), false)
  assert.equal(voiceDictationBlocksSubmit('error'), false)
  assert.equal(voiceDictationBlocksSubmit('requestingPermission'), true)
  assert.equal(voiceDictationBlocksSubmit('recording'), true)
  assert.equal(voiceDictationBlocksSubmit('transcribing'), true)
})

test('the PCM sample cap is one hour and accepts only its prefix', () => {
  assert.equal(VOICE_DICTATION_MAX_SAMPLES, 3600 * 16_000)
  const longPast55Seconds = appendBoundedVoiceFrame(new Int16Array([1, 2]), 56 * 16_000)
  assert.equal(longPast55Seconds.reachedCap, false)
  assert.deepEqual(Array.from(longPast55Seconds.frame ?? []), [1, 2])

  const finalFrame = appendBoundedVoiceFrame(
    new Int16Array([1, 2, 3, 4]),
    VOICE_DICTATION_MAX_SAMPLES - 2,
  )
  assert.deepEqual(Array.from(finalFrame.frame ?? []), [1, 2])
  assert.equal(finalFrame.collectedSamples, VOICE_DICTATION_MAX_SAMPLES)
  assert.equal(finalFrame.reachedCap, true)

  const afterCap = appendBoundedVoiceFrame(new Int16Array([1]), VOICE_DICTATION_MAX_SAMPLES)
  assert.equal(afterCap.frame, null)
  assert.equal(afterCap.reachedCap, true)
})

test('elapsed time reads in minutes and seconds past the first minute', () => {
  assert.deepEqual(voiceDictationElapsed(59), { minutes: 0, seconds: 59 })
  assert.deepEqual(voiceDictationElapsed(60), { minutes: 1, seconds: 0 })
  assert.deepEqual(voiceDictationElapsed(3599), { minutes: 59, seconds: 59 })
})
