import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useIncomingCallOperation } from '../src/providers/useIncomingCallOperation'
import { foundationsDom } from './support/admin-foundations-dom'

test('call action completion and finalization belong only to the latest mounted generation and operation', async () => {
  void createRoot
  const view = foundationsDom()
  let actions!: ReturnType<typeof useIncomingCallOperation>
  const Capture = () => { actions = useIncomingCallOperation(); return null }
  const identity = { apiOrigin: 'https://app.example', userId: 'one', organizationId: 'org', teamId: 'one' }
  try {
    activateTeamContent(identity)
    await act(async () => view.root.render(h(StrictMode, null, h(Capture))))
    let first!: ReturnType<typeof actions.begin>
    let second!: ReturnType<typeof actions.begin>
    await act(async () => { first = actions.begin(); second = actions.begin() })
    assert.equal(first.isCurrent(), false)
    assert.equal(second.isCurrent(), true)
    await act(async () => first.finish())
    assert.equal(actions.pending, true, 'an old finalizer cannot enable controls for a newer operation')
    await act(async () => actions.cancel())
    assert.equal(second.isCurrent(), false, 'dismissal invalidates late responses')
    for (const boundary of [() => activateTeamContent({ ...identity, teamId: 'two' }),
      () => activateTeamContent({ ...identity, userId: 'two' }), retireTeamContent]) {
      await act(async () => { first = actions.begin() })
      await act(async () => boundary())
      assert.equal(first.isCurrent(), false)
      assert.equal(actions.pending, false)
      await act(async () => { second = actions.begin(); first.finish() })
      assert.equal(actions.pending, true)
      await act(async () => second.finish())
      assert.equal(actions.pending, false)
    }
    await act(async () => { first = actions.begin(); view.root.render(null) })
    assert.equal(first.isCurrent(), false, 'unmount fences even an otherwise-current operation')
  } finally { await view.close(); retireTeamContent() }
})
