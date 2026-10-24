import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'

import { TeamSwitchCurtain } from '../src/layouts/tenant/TeamSwitchCurtain'

const organisation = { externalOrgId: 'org', name: 'Acme', slug: 'acme', iconUrl: null }

test('a known incoming handoff shows opening status without another sign-in action', () => {
  const html = renderToStaticMarkup(createElement(TeamSwitchCurtain, {
    organisation, signInOrigin: 'https://nessie.works', fading: false, showSignIn: false,
  }))
  assert.match(html, /role="status"/)
  assert.match(html, /Acme/)
  assert.doesNotMatch(html, /<button/)
})

test('ordinary stalled entry keeps its established sign-in recovery action', () => {
  const html = renderToStaticMarkup(createElement(TeamSwitchCurtain, {
    organisation, signInOrigin: 'https://nessie.works', fading: false,
  }))
  assert.match(html, /<button/)
})
