import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BASIC_CATALOG_ID, readBasicChatSurface } from '@nessie/schemas'

import { BasicChatResult } from '../src/components/features/channels/BasicChatResult.js'
import { integrationResultSurface } from '../src/components/features/channels/integration-result-surface.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('flat result fields, labels and reviewed actions are composed from Basic nodes', () => {
  const surface = integrationResultSurface({
    kind: 'integration', status: 'completed', title: 'Risk report', summary: 'Ready',
    fields: [{ label: 'Signals', value: 'Three' }],
    actions: [{ type: 'link', label: 'Read report', href: 'https://example.com/report' },
      { type: 'link', label: 'Unavailable', href: 'data:text/html,fake' }],
  }, 'result0', 'DeepSignal', 'Completed')
  assert.equal(surface.createSurface.catalogId, BASIC_CATALOG_ID)
  assert.deepEqual(surface.createSurface.components.filter(node => node.component === 'Button').map(node =>
    'functionCall' in node.action && node.action.functionCall.args.url), ['https://example.com/report'])
  const html = renderToStaticMarkup(createElement(BasicChatResult, { surface }))
  for (const text of ['DeepSignal', 'Completed', 'Risk report', 'Ready', 'Signals', 'Three', 'Read report', 'Unavailable']) {
    assert.ok(html.includes(text), text)
  }
  assert.match(html, /href="https:\/\/example.com\/report"/)
  assert.match(html, /rel="noopener noreferrer"/)
  assert.doesNotMatch(html, /data:text/)
})

test('incoming bound text renders as escaped content without loading external resources', () => {
  const surface = readBasicChatSurface({ version: '1.0', createSurface: {
    surfaceId: 'signal', catalogId: BASIC_CATALOG_ID, dataModel: { title: '<img src=bad>' },
    components: [{ id: 'root', component: 'Card', child: 'headline' },
      { id: 'headline', component: 'Text', text: { '@path': '/title' } }],
  } })
  assert.ok(surface)
  const html = renderToStaticMarkup(createElement(BasicChatResult, { surface }))
  assert.match(html, /&lt;img src=bad&gt;/)
  assert.doesNotMatch(html, /<img/)
})
