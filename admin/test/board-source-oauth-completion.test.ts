import assert from 'node:assert/strict'
import test from 'node:test'
import { postBoardSourceTrelloResult, readBoardSourceCompletion } from '../src/facades/board-sources/oauth-completion'

test('the API-origin popup completion requires origin, popup, attempt and a boolean outcome together', () => {
  const popup = {} as Window
  for (const callbackOrigin of ['http://localhost:5454', 'https://api.nessie.works']) {
    const attempt = { popup, callbackOrigin, state: 'current-attempt', provider: 'linear' }
    const event = { source: popup, origin: callbackOrigin,
      data: { source: 'nessie-board-source', state: attempt.state, ok: true } }
    assert.deepEqual(readBoardSourceCompletion(event, attempt), { kind: 'completed', ok: true })
    assert.deepEqual(readBoardSourceCompletion({ ...event, data: { ...event.data, ok: false } }, attempt),
      { kind: 'completed', ok: false })
    assert.equal(readBoardSourceCompletion({ ...event, origin: 'https://evil.example' }, attempt), null)
    assert.equal(readBoardSourceCompletion({ ...event, source: {} as Window }, attempt), null)
    assert.equal(readBoardSourceCompletion({ ...event, data: { ...event.data, state: 'older-attempt' } }, attempt), null)
    assert.equal(readBoardSourceCompletion({ ...event, data: { ...event.data, ok: 'yes' } }, attempt), null)
    assert.equal(readBoardSourceCompletion({ ...event, data: { ...event.data, connectionId: 'forged' } }, attempt), null)
    assert.equal(readBoardSourceCompletion(event, null), null)
  }
})

test('only an exact Trello attempt accepts the intermediate token, and its acknowledgement contains no token', () => {
  const posted: unknown[] = []
  const popup = { postMessage: (...args: unknown[]) => posted.push(args) } as unknown as Window
  const attempt = { popup, callbackOrigin: 'https://api.example', state: 'current-state', provider: 'trello' }
  const event = { source: popup, origin: attempt.callbackOrigin, data: {
    source: 'nessie-board-source', phase: 'trello-token', state: attempt.state, token: 'synthetic-fixture-token',
  } }
  assert.deepEqual(readBoardSourceCompletion(event, attempt), { kind: 'trello-token', token: 'synthetic-fixture-token' })
  assert.equal(readBoardSourceCompletion(event, { ...attempt, provider: 'linear' }), null)
  assert.equal(readBoardSourceCompletion({ ...event, data: { ...event.data, token: '' } }, attempt), null)
  assert.equal(readBoardSourceCompletion({ ...event, data: { ...event.data, phase: 'unknown' } }, attempt), null)
  assert.equal(readBoardSourceCompletion(event, null), null, 'consumed local attempts reject replay')
  postBoardSourceTrelloResult(attempt, true)
  assert.deepEqual(posted, [[{ source: 'nessie-board-source', phase: 'trello-result', state: attempt.state, ok: true },
    attempt.callbackOrigin]])
  assert.doesNotThrow(() => postBoardSourceTrelloResult({ ...attempt, popup: {
    postMessage: () => { throw new Error('Popup closed') },
  } as unknown as Window }, true))
})
