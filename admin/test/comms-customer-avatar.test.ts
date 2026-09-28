import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  CUSTOMER_AVATAR_EYES,
  CUSTOMER_AVATAR_MOUTHS,
  CUSTOMER_AVATAR_TONES,
  customerAvatarFace,
} from '../src/components/features/comms/customer-avatar.js'
import { CustomerIdentityTile } from '../src/components/features/comms/CustomerIdentityTile.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// docs/plans/2026-09-28-comms/dashboard.md §6: a seed always draws the same
// generated face, and the faces spread across every tone and feature.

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

test('tones, eyes and mouths are all used and evenly spread', () => {
  const tones = new Map<number, number>()
  const eyes = new Set<string>()
  const mouths = new Set<string>()
  const samples = 4000
  for (let index = 0; index < samples; index += 1) {
    const face = customerAvatarFace(`customer-${index}@example.test`)
    tones.set(face.tone, (tones.get(face.tone) ?? 0) + 1)
    eyes.add(face.eyes)
    mouths.add(face.mouth)
  }
  assert.equal(tones.size, CUSTOMER_AVATAR_TONES)
  for (const [tone, count] of tones) {
    const share = count / samples
    assert.ok(share > 0.08 && share < 0.17, `tone ${tone} holds ${(share * 100).toFixed(1)}% of faces`)
  }
  assert.deepEqual([...eyes].sort(), [...CUSTOMER_AVATAR_EYES].sort())
  assert.deepEqual([...mouths].sort(), [...CUSTOMER_AVATAR_MOUTHS].sort())
})

test('the tile is the house identity tile, named for the customer, drawing its tone and face', () => {
  const face = customerAvatarFace('ada@example.test')
  const markup = renderToStaticMarkup(createElement(CustomerIdentityTile, {
    name: 'Ada Lovelace', seed: 'ada@example.test', size: 36,
  }))
  assert.match(markup, new RegExp(`customer-avatar-tone-${face.tone}`))
  assert.match(markup, /<svg[^>]*viewBox="0 0 32 32"/)
  assert.match(markup, /width:36px;height:36px/)
  assert.doesNotMatch(markup, /Ada Lovelace<\/span>/, 'no initials: the face is the fallback')
})
