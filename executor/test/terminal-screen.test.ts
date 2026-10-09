import assert from 'node:assert/strict'
import test from 'node:test'
import { sessionScreenPage } from '../src/coding-session/session-view.js'

test('terminal reads page through all retained history without losing the live screen', async () => {
  const screen = {
    ansi: Array.from({ length: 600 }, (_, index) => `line-${index}`).join('\r\n'),
    cols: 120, rows: 36, kind: 'terminal' as const, capturedAt: new Date().toISOString(),
  }
  const live = await sessionScreenPage(screen)
  assert.equal(live.maxScrollOffset, 500)
  assert.equal(live.scrollOffset, 0)
  assert.equal(live.text.split('\n')[0], 'line-564')
  const previous = await sessionScreenPage(screen, 36)
  assert.equal(previous.text.split('\n')[0], 'line-528')
  assert.equal(previous.text.split('\n').at(-1), 'line-563')
  const oldest = await sessionScreenPage(screen, 500)
  assert.equal(oldest.text.split('\n')[0], 'line-64')
  assert.deepEqual(await sessionScreenPage(screen), live)
})

test('short or missing terminal history reports the actual available offset', async () => {
  assert.deepEqual(await sessionScreenPage(null, 500), {
    text: 'No screen has been captured yet.', scrollOffset: 0, maxScrollOffset: 0,
  })
  const page = await sessionScreenPage({
    ansi: '\u001b[31mhello\u001b[0m', cols: 120, rows: 36, kind: 'terminal', capturedAt: new Date().toISOString(),
  }, 500)
  assert.equal(page.scrollOffset, 0)
  assert.equal(page.maxScrollOffset, 0)
  assert.equal(page.text.trim(), 'hello')
})
