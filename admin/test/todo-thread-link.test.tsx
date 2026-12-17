import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { AgentConversationRecordSchema } from '@nessie/schemas'
import { TodoThreadLinkView } from '../src/components/features/agents/todos/TodoThreadLink.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
const threadId = '00000000-0000-4000-8000-000000000101'
const channelId = '00000000-0000-4000-8000-000000000102'
const conversation = AgentConversationRecordSchema.parse({
  id: threadId, agentId: '00000000-0000-4000-8000-000000000103', title: 'Handover',
  titleIsDefault: false, source: null, isGeneral: false, startedByUserId: null, activeRun: null,
  channel: { id: channelId, label: 'Hotel', type: 'standard', systemChannelType: null, projectName: null },
  lastActivityAt: null, lastMessagePreview: null, unreadCount: 0, lastRunOutcome: null,
  createdAt: '2026-10-08T11:03:53.000Z',
})
const render = (overrides: Partial<Parameters<typeof TodoThreadLinkView>[0]> = {}) => renderToStaticMarkup(
  React.createElement(MemoryRouter, {}, React.createElement(TodoThreadLinkView, {
    threadId, conversation, unavailable: false, ...overrides,
  })),
)
test('the entitled conversation supplies the canonical channel and exact thread destination', () => {
  assert.match(render(), new RegExp(`href="/channels/${channelId}/threads/${threadId}"`))
  assert.doesNotMatch(render(), /threads\?threadId/)
})
test('missing, refused and previous-thread reads never render a misleading thread link', () => {
  for (const overrides of [{ threadId: null }, { conversation: undefined }, { unavailable: true },
    { conversation: { ...conversation, id: channelId } }]) assert.equal(render(overrides), '')
})
