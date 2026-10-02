import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TicketPriorityGlyph } from '../src/components/features/projects/kanban/ticket-meta.js'
import { PRIORITY_SIGNAL } from '../src/components/features/projects/kanban/task-meta.js'
import { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()

test('each priority has its own 2/3/4/5 bars and retains its existing colour', () => {
  for (const [priority, bars] of [['low', 2], ['medium', 3], ['high', 4], ['urgent', 5]] as const) {
    const html = renderToStaticMarkup(createElement(TicketPriorityGlyph, { priority }))
    assert.equal((html.match(/<rect /g) ?? []).length, bars)
    assert.ok(html.includes(PRIORITY_SIGNAL[priority]))
    assert.match(html, /role="img"/)
    const label = `${priority[0].toUpperCase()}${priority.slice(1)} priority`
    assert.ok(html.includes(`aria-label="${label}"`))
  }
})
