import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { ChannelMessageActions } from '../src/components/features/channels/ChannelMessageActions'
import { communicationPath } from '../src/facades/agents/communications'
import { initializeLocalization } from '../src/i18n/i18n'
import { surfaceParent } from '../src/navigation/surface-lookup'
import { matchSurface } from '../src/navigation/surfaces'

const noAction = () => undefined

test('projected exchanges retain Copy and expose no mutations even with permissive message flags', async () => {
  await initializeLocalization()
  const html = renderToStaticMarkup(createElement(ChannelMessageActions, {
    readOnly: true,
    canDelete: true, canEdit: true, content: 'Full brief', currentUserId: 'viewer', messageId: 'brief',
    reactions: [], resolveReactorName: () => 'Author',
    onAddReaction: noAction, onConfirmDelete: noAction, onReply: noAction, onStartEdit: noAction,
  }))
  assert.equal((html.match(/<button/g) ?? []).length, 1)
  assert.match(html, /Copy/)
  assert.doesNotMatch(html, /Add reaction|Reply|Edit|Delete/)
})

test('exchange URLs preserve composite IDs and have a registered origin-returning screen', () => {
  const path = communicationPath('agent', 'delegation:assignment')
  assert.equal(path, '/admin/agents/agent/communications/delegation%3Aassignment')
  assert.equal(matchSurface(path)?.surface.type, 'nested')
  assert.equal(surfaceParent(path)?.pathname, '/admin/agents/agent/communications')
})


test('clean history is a registered nested screen returning to Channels', () => {
  const path = '/admin/agents/agent/communications'
  assert.equal(matchSurface(path)?.surface.type, 'nested')
  assert.equal(surfaceParent(path)?.pathname, '/channels')
})
