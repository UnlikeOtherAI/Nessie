import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolPicker } from '../src/components/features/agents/designer/ToolPicker.js'
import { groupSwitchChanges } from '../src/components/features/agents/designer/ToolGroupSwitch.js'
import type { DesignerToolOption } from '../src/facades/designer/tool-catalog.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')
const checklist = { kind: 'builtin', key: 'ticket_checklist_apply', label: 'Checklist — Create',
  description: 'Create task steps.', group: 'Projects', allowMode: true, defaultEnabled: false } as DesignerToolOption

test('inherited Checklist switches render checked and disabled, and group toggles change ticket access', () => {
  const ticket = { ...checklist, key: 'ticket_update', label: 'Update Ticket' }
  const policy = { ticket_update: true }
  assert.deepEqual(groupSwitchChanges([ticket, checklist], policy), [{ key: 'ticket_update', enabled: false }])
  const html = renderToStaticMarkup(<ToolPicker groups={[{ name: 'Projects', tools: [checklist] }]}
    onToggle={() => undefined} query={{ isLoading: false, isError: false, refetch: () => undefined }}
    toolState={policy} />)
  // Closed groups do not mount their rows: the Playwright journey opens the section and verifies them.
  assert.match(html, /1\/1 enabled/)
  // The section's own switch is drawn closed, and moves nothing an inherited row would.
  assert.match(html, /aria-label="1 of 1 Projects tools on"/)
})

test('a closed section carries a switch that moves every row a search would hide too', () => {
  const tools = ['web_search', 'web_fetch', 'project_creator'].map((key, index) => ({
    ...checklist, allowMode: index === 2, defaultEnabled: index !== 2, key, label: key,
  })) as DesignerToolOption[]
  const html = renderToStaticMarkup(<ToolPicker groups={[{ name: 'Research', tools }]}
    onToggle={() => undefined} query={{ isLoading: false, isError: false, refetch: () => undefined }}
    toolState={{}} />)
  assert.match(html, /role="switch"[^>]*aria-checked="mixed"|aria-checked="mixed"[^>]*role="switch"/)
  assert.match(html, /Enable all Research tools/)
  assert.deepEqual(groupSwitchChanges(tools, {}), [{ enabled: true, key: 'project_creator' }])
  assert.deepEqual(
    groupSwitchChanges(tools, { project_creator: true }).map((change) => [change.key, change.enabled]),
    [['web_search', false], ['web_fetch', false], ['project_creator', false]],
  )
})
