import { DICTATION_MAX_SECONDS } from '../../../../../native/dictation/contract'

export const VOICE_DICTATION_SAMPLE_RATE = 16_000
/** One dictation runs until it is stopped, up to the shared one-hour bound. */
export const VOICE_DICTATION_MAX_SAMPLES = DICTATION_MAX_SECONDS * VOICE_DICTATION_SAMPLE_RATE

export type VoiceDictationState =
  | 'idle'
  | 'requestingPermission'
  | 'recording'
  | 'transcribing'
  | 'error'

export const voiceDictationBlocksSubmit = (state: VoiceDictationState) =>
  state !== 'idle' && state !== 'error'

/** Accept only the one-hour prefix of a dictation's worklet frames. The sample
 * count is the bound; there is no wall-clock timer. */
export const appendBoundedVoiceFrame = (frame: Int16Array, collectedSamples: number) => {
  const remaining = VOICE_DICTATION_MAX_SAMPLES - collectedSamples
  if (remaining <= 0) {
    return { frame: null, collectedSamples, reachedCap: true }
  }
  const accepted = frame.length > remaining ? frame.slice(0, remaining) : frame
  const next = collectedSamples + accepted.length
  return { frame: accepted, collectedSamples: next, reachedCap: next >= VOICE_DICTATION_MAX_SAMPLES }
}

/** Seconds under a minute keep the plain label; longer recordings read as minutes and seconds. */
export const voiceDictationElapsed = (seconds: number) =>
  seconds < 60 ? { minutes: 0, seconds } : { minutes: Math.floor(seconds / 60), seconds: seconds % 60 }
