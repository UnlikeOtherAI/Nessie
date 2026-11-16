import { VOICE_DICTATION_SAMPLE_RATE } from './voice-dictation-state'

/** The Notes segment rule (`native/dictation/src/note_capture.rs`), at 16 kHz. */
export const VOICE_SEGMENT_MAX_SAMPLES = 30 * VOICE_DICTATION_SAMPLE_RATE
export const VOICE_SEGMENT_MIN_SAMPLES = 15 * VOICE_DICTATION_SAMPLE_RATE
/** Half a second of near-silence lets a segment of at least 15 s close early. */
export const VOICE_SEGMENT_SILENCE_SAMPLES = 8_000
/** |sample| < 0.01 of full scale counts as near-silence. */
export const VOICE_SEGMENT_SILENCE_LEVEL = 328

/**
 * Cuts one continuous recording into closed segments. Only the open segment is
 * held; each closed one is handed back at once for recognition.
 */
export class VoiceSegmenter {
  private buffer = new Int16Array(VOICE_SEGMENT_MAX_SAMPLES)
  private length = 0
  private silence = 0

  /** Returns the segments this frame closed, in order. */
  push(frame: Int16Array): Int16Array[] {
    const closed: Int16Array[] = []
    for (const sample of frame) {
      this.buffer[this.length] = sample
      this.length += 1
      this.silence = Math.abs(sample) < VOICE_SEGMENT_SILENCE_LEVEL ? this.silence + 1 : 0
      if (this.length >= VOICE_SEGMENT_MAX_SAMPLES
        || (this.length >= VOICE_SEGMENT_MIN_SAMPLES && this.silence >= VOICE_SEGMENT_SILENCE_SAMPLES)) {
        closed.push(this.take())
      }
    }
    return closed
  }

  /** The open segment, possibly empty; the segmenter starts afresh. */
  take(): Int16Array {
    const segment = this.buffer.slice(0, this.length)
    this.length = 0
    this.silence = 0
    return segment
  }
}
