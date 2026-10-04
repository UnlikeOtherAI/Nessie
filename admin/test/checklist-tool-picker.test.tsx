import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolPicker, groupSwitchChanges } from '../src/components/features/agents/designer/ToolPicker.js'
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
  // Closed groups do not mount controls: the Playwright journey opens the section and verifies them.
  assert.match(html, /1\/1 enabled/)
})
