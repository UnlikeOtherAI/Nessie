import { VOICE_DICTATION_SAMPLE_RATE } from './voice-dictation-state'

/** The Notes segment rule (`native/dictation/src/note_capture.rs`), at 16 kHz. */
export const VOICE_SEGMENT_MAX_SAMPLES = 30 * VOICE_DICTATION_SAMPLE_RATE
export const VOICE_SEGMENT_MIN_SAMPLES = 15 * VOICE_DICTATION_SAMPLE_RATE
/** Half a second of near-silence lets a segment of at least 15 s close early. */
export const VOICE_SEGMENT_SILENCE_SAMPLES = 8_000
/** |sample| < 0.01 of full scale counts as near-silence. */
export const VOICE_SEGMENT_SILENCE_LEVEL = 328
/** A segment that reaches 30 s without a pause splits at its quietest 20 ms in the last 5 s. */
export const VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES = 320
export const VOICE_SEGMENT_SPLIT_SEARCH_SAMPLES = 5 * VOICE_DICTATION_SAMPLE_RATE

/**
 * Where a full segment splits: the centre of the 20 ms window with the lowest
 * mean magnitude in the last 5 s (ties go to the latest window).
 */
export const quietestSplit = (segment: Int16Array): number => {
  const window = VOICE_SEGMENT_SPLIT_WINDOW_SAMPLES
  const from = Math.max(0, segment.length - VOICE_SEGMENT_SPLIT_SEARCH_SAMPLES)
  let sum = 0
  for (let index = from; index < from + window; index += 1) sum += Math.abs(segment[index] ?? 0)
  let best = sum
  let bestStart = from
  for (let start = from + 1; start + window <= segment.length; start += 1) {
    sum += Math.abs(segment[start + window - 1] ?? 0) - Math.abs(segment[start - 1] ?? 0)
    if (sum <= best) { best = sum; bestStart = start }
  }
  return bestStart + window / 2
}

/**
 * Cuts one continuous recording into closed segments. Only the open segment is
 * held; each closed one is handed back at once for recognition. A pause closes
 * a segment of 15 s or more; a 30 s segment without one splits at its quietest
 * moment and carries the rest into the next segment, so no sample is lost and
 * a word is not cut where the speaker is loudest.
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
      if (this.length >= VOICE_SEGMENT_MIN_SAMPLES && this.silence >= VOICE_SEGMENT_SILENCE_SAMPLES) {
        closed.push(this.take())
      } else if (this.length >= VOICE_SEGMENT_MAX_SAMPLES) {
        closed.push(this.split())
      }
    }
    return closed
  }

  private split(): Int16Array {
    const at = quietestSplit(this.buffer.subarray(0, this.length))
    const segment = this.buffer.slice(0, at)
    this.buffer.copyWithin(0, at, this.length)
    this.length -= at
    this.silence = 0
    while (this.silence < this.length
      && Math.abs(this.buffer[this.length - 1 - this.silence] ?? 0) < VOICE_SEGMENT_SILENCE_LEVEL) this.silence += 1
    return segment
  }

  /** The open segment, possibly empty; the segmenter starts afresh. The one-hour cap ends here, unsplit. */
  take(): Int16Array {
    const segment = this.buffer.slice(0, this.length)
    this.length = 0
    this.silence = 0
    return segment
  }
}
