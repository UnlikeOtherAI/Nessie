import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { CUSTOMER_AVATAR_FACES, customerAvatarFace } from '../src/components/features/comms/customer-avatar.js'
import { CustomerIdentityTile } from '../src/components/features/comms/CustomerIdentityTile.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// docs/plans/2026-09-28-comms/dashboard.md §6: the customer tile draws the
// seed's face through the house identity tile, and a stored picture over it.

test('the tile is the house identity tile, named for the customer, drawing its tone and face', () => {
  const face = customerAvatarFace('ada@example.test')
  const markup = renderToStaticMarkup(createElement(CustomerIdentityTile, {
    name: 'Ada Lovelace', seed: 'ada@example.test', size: 36,
  }))
  assert.match(markup, new RegExp(`customer-avatar-tone-${face.tone}`))
  assert.match(markup, new RegExp(`<svg[^>]*data-face="${face.face}"[^>]*viewBox="3 3 26 26"`))
  assert.match(markup, /width:36px;height:36px/)
  assert.doesNotMatch(markup, /Ada Lovelace<\/span>/, 'no initials: the face is the fallback')
})

test('a stored picture is asked for only with a session, and the face shows until it loads', () => {
  // No session here: the authenticated bytes are never requested, and the
  // generated face is what renders — as it does while a picture loads or fails.
  const markup = renderToStaticMarkup(createElement(CustomerIdentityTile, {
    name: 'Lucía Fernández', seed: 'lucia', size: 36, pictureUrl: '/api/attachments/a/thumbnail',
  }))
  assert.match(markup, /<svg[^>]*data-face=/)
  assert.doesNotMatch(markup, /<img/)
})

test('every face is a distinct drawing', () => {
  const drawings = new Set(CUSTOMER_AVATAR_FACES.map((name) => {
    const seed = [...Array(400).keys()].map((index) => `face-${index}`)
      .find((candidate) => customerAvatarFace(candidate).face === name)
    assert.ok(seed, `some seed draws ${name}`)
    return renderToStaticMarkup(createElement(CustomerIdentityTile, { name: 'X', seed, size: 32 }))
      .replace(/customer-avatar-tone-\d+/, '').replace(/data-face="[^"]+"/, '')
  }))
  assert.equal(drawings.size, CUSTOMER_AVATAR_FACES.length)
})
