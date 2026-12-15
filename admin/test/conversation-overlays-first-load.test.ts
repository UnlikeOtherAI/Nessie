import assert from 'node:assert/strict'
import test from 'node:test'

import { collectEdges } from '../../scripts/lint-admin-first-load.mjs'
import { chatToolColumnCrowded } from '../src/components/features/channels/tool-rail/chat-tools'

// docs/standards/admin/first-load.md: what opens over or beside a conversation
// stays out of the conversation screen's own download. The gate's doorway rule
// names dialogs, drawers and sheets; a panel or a dock is none of those by
// name, so the ones that stand beside a conversation are held out of its
// screen's static imports here.

const ON_DEMAND = [
  'channels/thread-panel/ThreadReplyPanel.tsx',
  'channels/tool-rail/ChatToolDock.tsx',
  'channels/tool-rail/ChatBrowserPip.tsx',
  'browser-cloud/AgentScreenPanel.tsx',
  'browser-cloud/AgentScreenViewer.tsx',
  'browser-cloud/BrowserLastState.tsx',
  'browser-cloud/AgentBrowserPanel.tsx',
  'browser-cloud/ChromeCookieImportDialog.tsx',
  'channels/workspace/ChannelCallDialogs.tsx',
  'channels/workspace/ChannelInfoDrawers.tsx',
  'channels/ChannelAgentInfoDrawer.tsx',
  'channels/ChannelUserInfoDrawer.tsx',
  'channels/CallerCallDialog.tsx',
  'channels/VoiceCallDialog.tsx',
]

test('nothing that opens over or beside a conversation loads with the conversation screen', () => {
  const { landing } = collectEdges()
  const loaded = ON_DEMAND.filter((file) => landing.has(`admin/src/components/features/${file}`))
  assert.deepEqual(loaded, [])
})

test('what holds their place is with the conversation screen, so nothing appears late or moves it', () => {
  const { landing } = collectEdges()
  const feature = (file: string) => landing.has(`admin/src/components/features/${file}`)
  // The rail stands in for the dock, working, until the dock lands.
  assert.equal(feature('channels/tool-rail/LazyChatToolDock.tsx'), true)
  assert.equal(feature('channels/tool-rail/ChatToolRail.tsx'), true)
  // The two columns keep their frame and their width while their code is on the way.
  assert.equal(feature('channels/thread-panel/LazyThreadReplyPanel.tsx'), true)
  assert.equal(feature('browser-cloud/LazyAgentScreenPanel.tsx'), true)
  assert.equal(landing.has('admin/src/components/shared/SidePanelShell.tsx'), true)
})

test('a tool column stands down only for another panel in a window too narrow for both', () => {
  assert.equal(chatToolColumnCrowded({ otherPanelOpen: true, roomForBoth: false, routed: false }), true)
  assert.equal(chatToolColumnCrowded({ otherPanelOpen: false, roomForBoth: false, routed: false }), false)
  assert.equal(chatToolColumnCrowded({ otherPanelOpen: true, roomForBoth: true, routed: false }), false)
  // A tool the URL names is a screen the reader navigated to: never crowded out.
  assert.equal(chatToolColumnCrowded({ otherPanelOpen: true, roomForBoth: false, routed: true }), false)
})
