import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createInstance } from 'i18next'
import english from '../src/i18n/locales/en-GB/channels.json'
import czech from '../src/i18n/locales/cs/channels.json'

import {
  AGENT_PAGE_ACTION_ID,
  AGENT_PAGE_ACTION_PRIORITY,
  agentPageHeaderActions,
  agentPagePath,
} from '../src/components/features/channels/agent-page-doorway'
import { CHAT_TOOL_ACTION_PRIORITY } from '../src/components/features/channels/tool-rail/chat-tools'
import { partitionPageHeaderActions } from '../src/components/shared/responsive-page-header-layout'

/**
 * A conversation with one agent used to repeat that agent's page in an Agent
 * section. The page is now the one place its instructions, tools and setup are
 * read, and the conversation's header keeps one quiet way to it. These pin
 * where that doorway is offered, what it opens and how it is drawn, so none of
 * it drifts back into the header component where it cannot be read without a
 * DOM.
 */

const source = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), 'utf8')

const localization = createInstance()
await localization.init({ lng: 'en-GB', defaultNS: 'channels', fallbackLng: false,
  resources: { 'en-GB': { channels: english }, cs: { channels: czech } } })
const translate = (key: string): string => String(localization.t(key))

const AGENT = { id: '22f080e4-a151-4862-8eaf-29ca7150ecac' }

describe('the agent page doorway on a conversation header', () => {
  it('is one action where the conversation is with one agent, and none anywhere else', () => {
    const actions = agentPageHeaderActions({ agent: AGENT, onOpen: () => undefined, t: translate })
    assert.deepEqual(actions.map((action) => action.id), [AGENT_PAGE_ACTION_ID])
    // A room, a person-to-person conversation and a conversation with several agents.
    assert.deepEqual(agentPageHeaderActions({ agent: null, onOpen: () => undefined, t: translate }), [])
  })

  it('opens that agent\'s own page through the caller\'s navigation', () => {
    const opened: string[] = []
    const [action] = agentPageHeaderActions({ agent: AGENT, onOpen: (path) => opened.push(path), t: translate })
    assert.ok(action && 'onSelect' in action)
    action.onSelect()
    assert.deepEqual(opened, [`/admin/agents/${AGENT.id}`])
    assert.equal(agentPagePath(AGENT.id), `/admin/agents/${AGENT.id}`)
  })

  it('is a quiet icon control whose label is its accessible name and tooltip', () => {
    const [action] = agentPageHeaderActions({ agent: AGENT, onOpen: () => undefined, t: translate })
    assert.ok(action)
    assert.equal(action.compact, true)
    assert.equal(action.icon, 'bot')
    assert.equal(action.label, 'Open agent page')
    assert.equal(action.kind ?? 'button', 'button')
    // Never a filled button: it opens a page, it starts nothing.
    assert.notEqual(action.primary, true)
    assert.equal(action.priority, AGENT_PAGE_ACTION_PRIORITY)
  })

  it('uses the viewer language', () => {
    const [action] = agentPageHeaderActions({ agent: AGENT, onOpen: () => undefined,
      t: (key) => String(localization.t(key, { lng: 'cs' })) })
    assert.equal(action?.label, czech.header.openAgentPage)
    assert.notEqual(czech.header.openAgentPage, english.header.openAgentPage)
  })

  it('stays reachable through More when a phone header runs out of room', () => {
    const width = 44
    const layout = [
      { id: 'favorite', priority: 90, width },
      { id: 'chat-tool-conversations', primary: true, priority: CHAT_TOOL_ACTION_PRIORITY, width },
      { id: AGENT_PAGE_ACTION_ID, priority: AGENT_PAGE_ACTION_PRIORITY, width },
      { id: 'call', priority: 50, width },
      { id: 'search', priority: 40, width },
    ]
    const { overflowIds, visibleIds } = partitionPageHeaderActions(layout, 100, 44)
    assert.deepEqual(visibleIds, ['chat-tool-conversations'])
    assert.ok(overflowIds.includes(AGENT_PAGE_ACTION_ID))
  })

  it('is spread into the one header action list, for the conversation\'s single agent', () => {
    const header = source('components/features/channels/ChannelHeader.tsx')
    assert.match(header, /const canOpenAgent = useTeamSectionAccess\('admin'\)/)
    assert.match(header, /\.\.\.agentPageHeaderActions\(\{ agent: canOpenAgent \? conversationAgent : null, onOpen: onOpenRoute, t \}\)/)
    assert.doesNotMatch(header, /<header[\s>]/, 'the header is still ScreenHeader\'s')
    // The subject comes from the one rule that decides the agent sections.
    const surfaceHeader = source('components/features/channels/workspace/ConversationSurfaceHeader.tsx')
    assert.match(surfaceHeader, /conversationAgent=\{surface\.conversationAgent\}/)
  })

  it('replaced the Agent section rather than joining it', () => {
    const panels = source('components/features/channels/ChannelTabPanels.tsx')
    assert.doesNotMatch(panels, /ChannelAgentPanel/)
    const strip = source('components/features/channels/ChannelTabBar.tsx')
    assert.doesNotMatch(strip, /channel-tab-agent'|tabs\.agent'/)
  })
})
