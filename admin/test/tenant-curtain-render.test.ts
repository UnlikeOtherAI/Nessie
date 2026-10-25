import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'

import { TeamSwitchCurtain } from '../src/layouts/tenant/TeamSwitchCurtain'
import { TeamOpeningCard } from '../src/components/primitives/TeamOpeningCard'

const organisation = { externalOrgId: 'org', name: 'Acme', slug: 'acme', iconUrl: null }

test('a known incoming handoff shows opening status without another sign-in action', () => {
  const html = renderToStaticMarkup(createElement(TeamSwitchCurtain, {
    organisation, signInOrigin: 'https://nessie.works', fading: false, showSignIn: false,
  }))
  assert.match(html, /role="status"/)
  assert.match(html, /Acme/)
  assert.match(html, /class="team-opening__card"/)
  assert.doesNotMatch(html, /<button/)
})

test('ordinary stalled entry keeps its established sign-in recovery action', () => {
  const html = renderToStaticMarkup(createElement(TeamSwitchCurtain, {
    organisation, signInOrigin: 'https://nessie.works', fading: false,
  }))
  assert.match(html, /<button/)
})

test('the admitted team name and picture take precedence over its organisation branding', () => {
  const html = renderToStaticMarkup(createElement(TeamSwitchCurtain, {
    organisation, signInOrigin: 'https://nessie.works', fading: false, showSignIn: false,
    name: 'Design', imageUrl: 'https://images.example/design.png',
  }))
  assert.match(html, /<h1[^>]*>Design<\/h1>/)
  assert.match(html, /src="https:\/\/images.example\/design.png"/)
  assert.doesNotMatch(html, /Acme|<button/)
})

test('an unnamed bootstrap card announces its status without inventing a team identity', () => {
  const html = renderToStaticMarkup(createElement(TeamOpeningCard, { message: 'Opening your team…' }))
  assert.match(html, /role="status" aria-live="polite">Opening your team…/)
  assert.doesNotMatch(html, /<h1|<img|<button/)
})

test('a long team name remains complete and escaped, with only the supplied recovery action', () => {
  const name = 'A very long team name <Design & Research>'
  const html = renderToStaticMarkup(createElement(TeamOpeningCard, {
    name, message: 'Opening your team…',
  }, createElement('button', { type: 'button' }, 'Sign in')))
  assert.match(html, /A very long team name &lt;Design &amp; Research&gt;/)
  assert.equal((html.match(/<button/g) ?? []).length, 1)
})
