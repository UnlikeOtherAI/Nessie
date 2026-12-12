import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { PresenceBadge } from '../src/components/primitives/PresenceBadge.js'
import { AvatarBadges } from '../src/components/shared/AvatarBadges.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * The one presence mark every teammate wears, Clients included: three human
 * states drawn from theme tokens, each naming itself for the browser suites,
 * and nothing drawn at all where presence is unknown.
 */
const render = (state: 'online' | 'away' | 'offline') =>
  renderToStaticMarkup(createElement(PresenceBadge, { size: 8, state }))

test('each human state draws its own mark from theme tokens and names it', () => {
  const online = render('online')
  const away = render('away')
  const offline = render('offline')
  assert.match(online, /data-presence="online"/)
  assert.match(online, /background:var\(--success\)/)
  assert.match(away, /data-presence="away"/)
  assert.match(away, /background:var\(--warning\)/)
  assert.match(offline, /data-presence="offline"/)
  assert.match(offline, /var\(--muted\)/)
  for (const markup of [online, away, offline]) {
    assert.match(markup, /aria-hidden="true"/)
    assert.doesNotMatch(markup, /#[0-9a-f]{3,6}\b/i, 'a human mark uses no colour outside the tokens')
  }
})

test('without a presence source an avatar is drawn bare, never with a guessed dot', () => {
  const markup = renderToStaticMarkup(createElement(AvatarBadges, { size: 18, userId: 'someone' },
    createElement('span', { id: 'tile' })))
  assert.equal(markup, '<span id="tile"></span>')
})
