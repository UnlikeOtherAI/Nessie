import assert from 'node:assert/strict'
import test from 'node:test'

import { collectEdges } from '../../scripts/lint-admin-first-load.mjs'

// docs/standards/admin/first-load.md: a conversation opens on its messages,
// and every other section's code loads when its tab is opened. The first-load
// gate checks the shell and the surfaces named as dialogs; a tab panel is
// neither, so this is what says when one is imported statically again.
//
// Automations is absent: the conversation's Details draws the same panel and
// imports it.

const FEATURES = 'admin/src/components/features'

const ON_DEMAND = [
  `${FEATURES}/channels/panels/ChannelFilesPanel.tsx`,
  `${FEATURES}/channels/panels/ChannelAgentsPanel.tsx`,
  `${FEATURES}/agents/todos/AgentTodosTab.tsx`,
  `${FEATURES}/agents/todos/TodoItemEditor.tsx`,
  `${FEATURES}/agents/AgentTriggerPanel.tsx`,
  `${FEATURES}/triggers/TriggerEditorDialog.tsx`,
]

test('a conversation\'s sections stay out of the code its screen loads with', () => {
  const { landing } = collectEdges()
  const loaded = ON_DEMAND.filter((file) => landing.has(file))
  assert.deepEqual(
    loaded,
    [],
    `${loaded.join(', ')}: reached from the landing screen by static imports. `
      + 'See which with node scripts/lint-admin-first-load.mjs --why <file>.',
  )
})
