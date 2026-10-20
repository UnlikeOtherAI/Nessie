/** Streaming conversion between Twilio's 8 kHz G.711 mu-law and PCM audio. */

const MULAW_BIAS = 0x84
const MULAW_CLIP = 32_635

export const decodeMulawSample = (encoded: number): number => {
  const value = (~encoded) & 0xff
  const magnitude = (((value & 0x0f) << 3) + MULAW_BIAS) << ((value >> 4) & 0x07)
  const linear = magnitude - MULAW_BIAS
  return (value & 0x80) === 0 ? linear : -linear
}

export const encodeMulawSample = (linear: number): number => {
  const negative = linear < 0
  const clipped = Math.min(Math.abs(Math.trunc(linear)), MULAW_CLIP) + MULAW_BIAS
  let exponent = 7
  for (let mask = 0x4000; exponent > 0 && (clipped & mask) === 0; mask >>= 1) exponent -= 1
  const mantissa = (clipped >> (exponent + 3)) & 0x0f
  return (~((negative ? 0x80 : 0) | (exponent << 4) | mantissa)) & 0xff
}

export const decodePcm16le = (bytes: Buffer): Int16Array => {
  if (bytes.length % 2 !== 0) throw new Error('PCM audio ended between samples')
  const samples = new Int16Array(bytes.length / 2)
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = bytes.readInt16LE(index * 2)
  }
  return samples
}

export const encodePcm16le = (samples: Int16Array): Buffer => {
  const bytes = Buffer.allocUnsafe(samples.length * 2)
  for (let index = 0; index < samples.length; index += 1) {
    bytes.writeInt16LE(samples[index] ?? 0, index * 2)
  }
  return bytes
}

/** Linear interpolation doubles Twilio's 8 kHz input for Gemini's 16 kHz input. */
export const createMulaw8kToPcm16k = () => {
  let previous: number | null = null
  return (mulaw: Buffer): Int16Array => {
    const output = new Int16Array(mulaw.length * 2)
    for (let index = 0; index < mulaw.length; index += 1) {
      const sample = decodeMulawSample(mulaw[index] ?? 0xff)
      output[index * 2] = Math.round(((previous ?? sample) + sample) / 2)
      output[index * 2 + 1] = sample
      previous = sample
    }
    return output
  }
}

/** 31-tap low-pass filter, with a 3.5 kHz passband before 24 → 8 kHz decimation. */
const downsampleTaps = (() => {
  const count = 31
  const middle = (count - 1) / 2
  const cutoff = 3_500 / 24_000
  const raw = Array.from({ length: count }, (_, index) => {
    const offset = index - middle
    const sinc = offset === 0 ? 2 * cutoff
      : Math.sin(2 * Math.PI * cutoff * offset) / (Math.PI * offset)
    const window = 0.54 - 0.46 * Math.cos((2 * Math.PI * index) / (count - 1))
    return sinc * window
  })
  const total = raw.reduce((sum, tap) => sum + tap, 0)
  return raw.map((tap) => tap / total)
})()

/** Maintains filter history and sample phase across model audio chunks. */
export const createPcm24kToMulaw8k = () => {
  const history = new Int16Array(downsampleTaps.length)
  let cursor = 0
  let received = 0
  return (samples: Int16Array): Buffer => {
    const output: number[] = []
    for (const sample of samples) {
      history[cursor] = sample
      cursor = (cursor + 1) % history.length
      received += 1
      if (received < history.length || (received - history.length) % 3 !== 0) continue
      let filtered = 0
      for (let tap = 0; tap < downsampleTaps.length; tap += 1) {
        filtered += (downsampleTaps[tap] ?? 0)
          * (history[(cursor + tap) % history.length] ?? 0)
      }
      output.push(encodeMulawSample(Math.max(-32_768, Math.min(32_767, Math.round(filtered)))))
    }
    return Buffer.from(output)
  }
}
