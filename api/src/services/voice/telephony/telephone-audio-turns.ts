import { decodeMulawSample } from './audio-codec.js'

/** One audio wire format a Ledger voice session can carry. */
export type VoiceAudioCodec = {
  format: 'audio/pcmu' | 'audio/pcm'
  /** Bytes per millisecond of mono audio: 8 for 8 kHz G.711, 48 for 24 kHz 16-bit PCM. */
  bytesPerMs: number
  /** Root-mean-square sample amplitude of a chunk, on the 16-bit linear scale. */
  energy: (audio: Buffer) => number
}

export const PCMU_8K: VoiceAudioCodec = {
  format: 'audio/pcmu', bytesPerMs: 8,
  energy: audio => {
    let sum = 0
    for (const encoded of audio) sum += decodeMulawSample(encoded) ** 2
    return audio.length > 0 ? Math.sqrt(sum / audio.length) : 0
  },
}

export const PCM16_24K: VoiceAudioCodec = {
  format: 'audio/pcm', bytesPerMs: 48,
  energy: audio => {
    const samples = Math.floor(audio.length / 2)
    let sum = 0
    for (let index = 0; index < samples; index += 1) sum += audio.readInt16LE(index * 2) ** 2
    return samples > 0 ? Math.sqrt(sum / samples) : 0
  },
}

/** Acoustic activity only. This never interprets words or caller intent. */
export const hasTelephoneSpeechEnergy = (audio: Buffer, codec: VoiceAudioCodec = PCMU_8K): boolean =>
  audio.length > 0 && codec.energy(audio) >= 550

/** Keep pre-roll and an utterance local until silence closes it. Ledger then
 * receives one complete utterance, with no dangling uncommitted silence.
 */
export const createTelephoneAudioTurns = (codec: VoiceAudioCodec = PCMU_8K) => {
  const preRoll = 200 * codec.bytesPerMs
  const maxTurn = 30_000 * codec.bytesPerMs
  const closingSilence = 600 * codec.bytesPerMs
  const minimumSpeech = 120 * codec.bytesPerMs
  let frames: Buffer[] = []
  let bytes = 0
  let speechBytes = 0
  let silenceBytes = 0
  let speaking = false
  return {
    push(audio: Buffer): { started: boolean; turn: Buffer | null } {
      const speech = hasTelephoneSpeechEnergy(audio, codec)
      const started = speech && !speaking
      if (speech) { speaking = true; silenceBytes = 0; speechBytes += audio.length }
      else silenceBytes += audio.length
      frames.push(audio)
      bytes += audio.length
      if (!speaking) {
        while (bytes > preRoll && frames.length > 1) bytes -= frames.shift()!.length
        return { started: false, turn: null }
      }
      if (bytes > maxTurn) throw new Error('Telephone utterance exceeded 30 seconds')
      if (silenceBytes < closingSilence) return { started, turn: null }
      const turn = speechBytes >= minimumSpeech ? Buffer.concat(frames, bytes) : null
      frames = []; bytes = 0; speechBytes = 0; silenceBytes = 0; speaking = false
      return { started, turn }
    },
  }
}
