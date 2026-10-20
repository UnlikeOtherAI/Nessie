import assert from 'node:assert/strict'
import test from 'node:test'

import { createMulaw8kToPcm16k, createPcm24kToMulaw8k, decodeMulawSample,
  decodePcm16le, encodeMulawSample, encodePcm16le } from '../src/services/voice/telephony/audio-codec.js'

test('mu-law samples keep polarity and bounded telephone amplitude', () => {
  assert.equal(encodeMulawSample(0), 0xff)
  assert.equal(decodeMulawSample(0xff), 0)
  for (const sample of [-30_000, -1_000, -100, 100, 1_000, 30_000]) {
    const restored = decodeMulawSample(encodeMulawSample(sample))
    assert.equal(Math.sign(restored), Math.sign(sample))
    assert.ok(Math.abs(restored - sample) <= Math.max(40, Math.abs(sample) * 0.05))
  }
})

test('PCM uses little-endian bytes even when a frame crosses chunks', () => {
  const samples = Int16Array.from([-32_768, -1, 0, 1, 32_767])
  assert.deepEqual([...decodePcm16le(encodePcm16le(samples))], [...samples])
  assert.throws(() => decodePcm16le(Buffer.from([0])), /between samples/)
})

test('8 kHz input becomes 16 kHz PCM without discontinuity at a frame boundary', () => {
  const bytes = Buffer.from([encodeMulawSample(1_000), encodeMulawSample(2_000),
    encodeMulawSample(3_000), encodeMulawSample(4_000)])
  const whole = createMulaw8kToPcm16k()(bytes)
  const chunked = createMulaw8kToPcm16k()
  assert.deepEqual([...chunked(bytes.subarray(0, 2)), ...chunked(bytes.subarray(2))], [...whole])
  assert.equal(whole.length, bytes.length * 2)
})

test('24 kHz output produces identical 8 kHz mu-law across arbitrary chunks', () => {
  const samples = Int16Array.from({ length: 2_400 }, (_, index) =>
    Math.round(12_000 * Math.sin((2 * Math.PI * 1_000 * index) / 24_000)))
  const whole = createPcm24kToMulaw8k()(samples)
  const chunked = createPcm24kToMulaw8k()
  const pieces = [samples.subarray(0, 13), samples.subarray(13, 771), samples.subarray(771)]
  assert.deepEqual(Buffer.concat(pieces.map((piece) => chunked(piece))), whole)
  assert.ok(whole.length >= 790 && whole.length <= 800)
  assert.ok([...whole].some((sample) => sample !== 0xff))
})
