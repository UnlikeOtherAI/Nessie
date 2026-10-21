import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareSiteAgentPageAction } from '../src/providers/site-agent-presentation.js'

test('a closed help rail or fallback cannot rerender the page during a leased dialog action', async () => {
  let changes = 0
  const change = () => { changes++ }
  const rail = { path: '/knowledge-base', open: false, wide: false, close: change, show: change }
  await prepareSiteAgentPageAction({ rail, wide: false, fallbackOpen: false, closeFallback: change })
  await prepareSiteAgentPageAction({ rail: undefined, wide: false, fallbackOpen: false, closeFallback: change })
  await prepareSiteAgentPageAction({ rail: { ...rail, open: true, wide: true }, wide: true,
    fallbackOpen: true, closeFallback: change })
  assert.equal(changes, 0)
})
