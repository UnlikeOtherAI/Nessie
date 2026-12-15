import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CUSTOMER_AVATAR_FACES,
  CUSTOMER_AVATAR_TONES,
  customerAvatarFace,
} from '../src/components/features/comms/customer-avatar.js'

// docs/plans/2026-09-28-comms/dashboard.md §6: a seed always draws the same
// generated face, the faces spread across every tone and drawing, and the dark
// ink reads on every tone in both themes.

test('the same seed draws the same face, however the address is written', () => {
  const face = customerAvatarFace('ada@example.test')
  assert.deepEqual(customerAvatarFace('ada@example.test'), face)
  assert.deepEqual(customerAvatarFace('  ADA@Example.TEST '), face)
  assert.notDeepEqual(
    [customerAvatarFace('ada@example.test'), customerAvatarFace('grace@example.test'), customerAvatarFace('alan@example.test')]
      .map((item) => JSON.stringify(item)),
    Array(3).fill(JSON.stringify(face)),
    'different customers do not all share one face',
  )
})

test('a seed’s face is fixed for good: these customers keep exactly these faces', () => {
  // A change here repaints every customer in every team; it must be deliberate.
  assert.deepEqual(customerAvatarFace('ada@example.test'), { tone: 1, face: 'glasses' })
  assert.deepEqual(customerAvatarFace('3f2b8c1e-5d4a-4f6b-9a7c-2e1d0b9c8a7f'), { tone: 7, face: 'fringe' })
})

test('tones and faces are all used and evenly spread', () => {
  const tones = new Map<number, number>()
  const faces = new Map<string, number>()
  const samples = 6000
  for (let index = 0; index < samples; index += 1) {
    const face = customerAvatarFace(`customer-${index}@example.test`)
    tones.set(face.tone, (tones.get(face.tone) ?? 0) + 1)
    faces.set(face.face, (faces.get(face.face) ?? 0) + 1)
  }
  assert.equal(tones.size, CUSTOMER_AVATAR_TONES)
  for (const [tone, count] of tones) {
    const share = count / samples
    assert.ok(share > 0.05 && share < 0.12, `tone ${tone} holds ${(share * 100).toFixed(1)}% of faces`)
  }
  assert.deepEqual([...faces.keys()].sort(), [...CUSTOMER_AVATAR_FACES].sort())
  for (const [face, count] of faces) {
    const share = count / samples
    assert.ok(share > 0.08 && share < 0.17, `${face} draws ${(share * 100).toFixed(1)}% of customers`)
  }
})

/** WCAG 2 relative luminance of a #rrggbb colour. */
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

const contrast = (left: string, right: string): number => {
  const [light, dark] = [luminance(left), luminance(right)].sort((a, b) => b - a)
  return (light! + 0.05) / (dark! + 0.05)
}

test('the dark ink keeps 4.5:1 on every tone, in the light and the dark theme', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const ink = /--customer-avatar-ink:\s*(#[0-9a-f]{6});/i.exec(css)?.[1]
  assert.ok(ink, 'the ink is a token')
  const themed = [...css.matchAll(/--customer-avatar-tone-(\d+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\);/gi)]
  const fallback = new Map([...css.matchAll(/--customer-avatar-tone-(\d+):\s*(#[0-9a-f]{6});/gi)]
    .map(([, index, value]) => [Number(index), value!]))
  assert.equal(themed.length, CUSTOMER_AVATAR_TONES)
  for (const [, index, light, dark] of themed) {
    assert.equal(fallback.get(Number(index)), light, `tone ${index} falls back to its light value`)
    for (const value of [light!, dark!]) {
      const ratio = contrast(value, ink)
      assert.ok(ratio >= 4.5, `tone ${index} ${value} gives the ink ${ratio.toFixed(2)}:1`)
    }
    assert.match(css, new RegExp(`\\.customer-avatar-tone-${index} \\{ --customer-avatar-tone: var\\(--customer-avatar-tone-${index}\\); \\}`))
  }
})
