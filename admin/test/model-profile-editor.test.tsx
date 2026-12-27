import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { emptyDraft, type ProfileEdit } from '../src/components/features/inference-models/home/model-profiles'
import { useProfileEditor } from '../src/components/features/inference-models/home/useProfileEditor'
import { installTestGlobals } from './support/install-test-globals'

test('a delayed profile refusal cannot erase newer typing or replay an obsolete offer switch', async t => {
  const { window } = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const restore = installTestGlobals({ window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(window.document.querySelector('main')!)
  t.after(async () => {
    await act(async () => root.unmount())
    restore()
    window.close()
  })
  const draft = { ...emptyDraft(), name: 'Discovery', model: 'model', provider: 'provider' }
  const writes: ProfileEdit[] = []
  let refuse!: (cause: Error) => void
  let editor!: ReturnType<typeof useProfileEditor>
  const Editor = () => {
    editor = useProfileEditor({ id: 'one', draft, multiStage: false }, () => {}, async (next, id) => {
      assert.equal(id, 'one')
      writes.push(next)
      if (writes.length === 1) await new Promise<void>((_, reject) => { refuse = reject })
      if (writes.length === 3) throw new Error('Refused')
    })
    return null
  }
  await act(async () => root.render(<Editor />))
  await act(async () => editor.change({ enabled: false }, 'now'))
  await act(async () => editor.change({ name: 'New name' }, 'rest'))
  await act(async () => refuse(new Error('Refused')))
  assert.equal(editor.draft.name, 'New name')
  assert.equal(editor.state, 'idle')
  await act(async () => editor.flush())
  assert.deepEqual(writes[1], { ...draft, enabled: false, name: 'New name' })

  await act(async () => editor.change({ enabled: true }, 'now'))
  assert.equal(editor.state, 'failed')
  assert.equal(editor.draft.enabled, false)
  await act(async () => editor.flush())
  assert.equal(writes.length, 3, 'a blur without another edit must not replace the failed save')
  await act(async () => editor.retry())
  assert.equal(editor.draft.enabled, true)
  assert.deepEqual(writes[3], writes[2])
  await act(async () => editor.change({ name: 'Temporary' }, 'rest'))
  await act(async () => editor.change({ name: ' ' }, 'rest'))
  await act(async () => editor.flush())
  assert.equal(writes.length, 4, 'blanking the name cancels the pending rename')
})
