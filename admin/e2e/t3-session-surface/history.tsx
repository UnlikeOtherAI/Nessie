import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { OrchestrationV2Projection, ThreadHistoryMerge, SourceContracts as C } from '@nessie/t3-session-source/client'
import { T3SessionHistory } from '../../src/components/features/executors/session/T3SessionHistory'
import { initializeLocalization } from '../../src/i18n/i18n'
import { fullItem, liveEvent, older, projection } from './history-data'
import '../../src/styles.css'

/** Render fixture only: original codecs/reducers, synthetic data, no admission or live transport claim. */
const Fixture = () => {
  const [state, setState] = useState(projection)
  const [more, setMore] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  return <main className="min-w-0 p-4" data-fixture="original-t3-history">
    <T3SessionHistory source={{ executorId: '7b323c69-b1c5-4afc-8d3d-8ea2d4ee0acb',
      environmentId: C.EnvironmentId.make('environment:一/%2F') }} projection={state}
      history={{ hasMoreHistory: more, historyCursor: more ? 'opaque/earlier%2F' : null }}
      loading={false} failed={failed}
      loadEarlier={() => {
        setAttempt(attempt + 1)
        if (!attempt) { setFailed(true); return }
        setState((current) => ThreadHistoryMerge.mergeOlderHistoryIntoProjection(current, [older]))
        setFailed(false)
        setMore(false)
      }}
      readItem={async (input, signal) => {
        signal.throwIfAborted()
        if (input.itemId !== fullItem.id || input.threadId !== fullItem.threadId) {
          throw new Error('Wrong original item')
        }
        return { item: fullItem }
      }} />
    <button type="button" className="admin-button admin-button-secondary mt-4" onClick={() => {
      setState((current) =>
        OrchestrationV2Projection.applyOrchestrationV2ProjectionEvent(current, liveEvent) ?? current)
    }}>Apply synthetic original event</button>
  </main>
}
await initializeLocalization()
const root = document.querySelector('#root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(<Fixture />)
