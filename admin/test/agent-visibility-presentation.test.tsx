import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'

import {
  AgentVisibilityPill,
  agentSelectionLabel,
} from '../src/components/shared/AgentVisibilityPill.js'
import { AgentVisibilityPicker } from '../src/components/features/agents/AgentVisibilityPicker.js'
import { agentOwnershipLabel } from '../src/components/features/agents/AgentOwnershipState.js'
import type { AgentRecord } from '../src/lib/api-client'
import { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()

const documentFor = (element: React.ReactElement): Document =>
  new JSDOM(`<body>${renderToStaticMarkup(element)}</body>`).window.document

test('shared visibility is shown independently from ownership terminology', () => {
  const document = documentFor(createElement(AgentVisibilityPill, { visibility: 'team' }))

  assert.equal(document.body.textContent, 'Shared')
  assert.equal(agentSelectionLabel('Morning Joke', 'team'), 'Morning Joke — Shared')
  assert.equal(agentSelectionLabel('Morning Joke', 'private'), 'Morning Joke — Private')
})

test('an owner label does not rename a shared agent as team-owned', () => {
  const agent = {
    id: 'agent-1',
    name: 'Morning Joke',
    ownerUserId: 'viewer-1',
    visibility: 'team',
  } as AgentRecord

  assert.equal(
    agentOwnershipLabel(agent, { userId: 'viewer-1' }),
    'Owned by you',
  )
  const teamOwnedLabel = agentOwnershipLabel(
    { ...agent, ownerUserId: null },
    { userId: 'viewer-1' },
  )
  assert.ok(teamOwnedLabel)
  assert.notEqual(teamOwnedLabel, agentSelectionLabel('Morning Joke', 'team'))
})

test('the hiring choice asks who the agent works for, and says it is final', () => {
  const team = documentFor(
    createElement(AgentVisibilityPicker, {
      name: 'Morning Joke',
      onChange: () => undefined,
      value: 'team',
    }),
  )

  assert.equal(team.querySelector('legend')?.textContent, 'Who will Morning Joke work for?')
  // The strip may keep a hidden copy of itself to measure against.
  assert.deepEqual([...new Set([...team.querySelectorAll('[role="radio"]')].map((radio) => radio.textContent))],
    ['Just me', 'The whole team'])
  // Outside a signed-in session there is no team name to give.
  assert.match(team.body.textContent ?? '',
    /It can work in shared channels in your team\. People in those channels can find and message it\./)
  assert.match(team.body.textContent ?? '', /This cannot be changed after hiring\./)
  assert.doesNotMatch(team.body.textContent ?? '', /Public|Private|Shared/)

  const me = documentFor(createElement(AgentVisibilityPicker, { onChange: () => undefined, value: 'private' }))
  assert.equal(me.querySelector('legend')?.textContent, 'Who will it work for?')
  assert.match(me.body.textContent ?? '', /Only you can see and message it\./)
})
