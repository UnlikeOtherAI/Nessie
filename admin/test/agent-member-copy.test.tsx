import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import { PersonAgents, PausedPrivateAgentsBucket } from '../src/components/features/members/PersonAgents.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
const localeI18n = i18n.cloneInstance({ lng: 'cs' })
await localeI18n.changeLanguage('cs')

const render = (element: React.ReactElement): string =>
  renderToStaticMarkup(createElement(I18nextProvider, { i18n: localeI18n }, element))

test('the member row says when its person has no agents in Czech', () => {
  assert.match(render(createElement(PersonAgents, { agents: [], token: null })), /Žádní agenti/)
})

test('paused private-agent counts use Czech plurals and expose no agent names', () => {
  for (const [count, text] of [
    [1, 'Pozastavený soukromý agent (1)'],
    [2, 'Pozastavení soukromí agenti (2)'],
    [5, 'Pozastavených soukromých agentů (5)'],
  ] as const) {
    const markup = render(createElement(PausedPrivateAgentsBucket, { count }))
    assert.ok(markup.includes(text))
    assert.match(markup, /Agenti jsou pozastaveni, protože jejich vlastníci jsou deaktivováni/)
  }
})
