const MAX_FRAME_BYTES = 16 * 1024

export type LocalInferenceStreamFrameType = 'output_text.delta' | 'reasoning_text.delta'

const payload = (type: LocalInferenceStreamFrameType, text: string): string => JSON.stringify({ type, text })

/** Split at Unicode code points and cap the encoded wire payload, not just its text. */
export const encodeLocalInferenceFrames = (type: LocalInferenceStreamFrameType, text: string): string[] => {
  const frames: string[] = []
  let current = ''
  const append = () => { frames.push(Buffer.from(payload(type, current), 'utf8').toString('base64url')) }
  for (const codePoint of text) {
    const candidate = current + codePoint
    if (Buffer.byteLength(payload(type, candidate), 'utf8') <= MAX_FRAME_BYTES) {
      current = candidate
      continue
    }
    if (!current) throw new Error('A local inference output character exceeds the frame limit.')
    append()
    current = codePoint
  }
  if (current) append()
  return frames
}
