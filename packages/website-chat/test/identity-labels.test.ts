import assert from 'node:assert/strict'
import test from 'node:test'
import { WebsiteChatPublicConfigSchema } from '@nessie/schemas'
import { responderName } from '../src/widget/context.js'
import { initialState, reduce } from '../src/widget/state.js'

test('unavailable team labels use the configured title and retain unnamed human reply identity', () => {
  const config = WebsiteChatPublicConfigSchema.parse({ key: 'wc_test', appearance: { title: 'Contact us' },
    intake: {}, responder: { teamName: null, agent: null }, availability: 'live' })
  assert.equal(responderName(config), 'Contact us')
  const message = { id: 'retained', author: 'person' as const,
    authorName: null, text: 'The reply remains here', at: '2026-10-17T10:00:00.000Z' }
  const state = reduce(initialState('live'), { type: 'event', event: { type: 'message', message } })
  assert.deepEqual(state.timeline, [{ kind: 'message', message }])
  assert.equal(state.timeline.some(entry => entry.kind === 'system'), false, 'no invented person joins')
})
