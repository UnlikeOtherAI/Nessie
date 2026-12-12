import { decodeMulawSample } from './audio-codec.js'

/** Acoustic activity only. This never interprets words or caller intent. */
export const hasTelephoneSpeechEnergy = (audio: Buffer): boolean => {
  let sum = 0
  for (const encoded of audio) sum += decodeMulawSample(encoded) ** 2
  return audio.length > 0 && Math.sqrt(sum / audio.length) >= 550
}

/** Keep pre-roll and an utterance local until silence closes it. Ledger then
 * receives one complete PCMU utterance, with no dangling uncommitted silence.
 * A caller who talks for 30 seconds without a pause has that much sent as one
 * turn and goes on talking into the next; the call never ends for it.
 */
const LONGEST_TURN_BYTES = 240_000
export const createTelephoneAudioTurns = () => {
  let frames: Buffer[] = []
  let bytes = 0
  let speechBytes = 0
  let silenceBytes = 0
  let speaking = false
  return {
    push(audio: Buffer): { started: boolean; turn: Buffer | null } {
      const speech = hasTelephoneSpeechEnergy(audio)
      const started = speech && !speaking
      if (speech) { speaking = true; silenceBytes = 0; speechBytes += audio.length }
      else silenceBytes += audio.length
      frames.push(audio)
      bytes += audio.length
      if (!speaking) {
        while (bytes > 1600 && frames.length > 1) bytes -= frames.shift()!.length
        return { started: false, turn: null }
      }
      if (silenceBytes < 4800 && bytes < LONGEST_TURN_BYTES) return { started, turn: null }
      const turn = speechBytes >= 960 ? Buffer.concat(frames, bytes) : null
      frames = []; bytes = 0; speechBytes = 0; silenceBytes = 0; speaking = false
      return { started, turn }
    },
  }
}
