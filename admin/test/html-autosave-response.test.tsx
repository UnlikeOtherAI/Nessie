import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { useHtmlAutosave, type SavedHtmlVersion } from '../src/components/features/knowledge/html/useHtmlAutosave'

test('a late successful save leaves the hook on the already displayed revision', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const globals = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, { document: dom.window.document, window: dom.window, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const reply = Promise.withResolvers<SavedHtmlVersion>()
  const file = { id: 'file', versionNumber: 1 }
  const bases: number[] = []
  const displayed: number[] = []
  let editor: ReturnType<typeof useHtmlAutosave>
  const Probe = ({ text, draftRevision }: { text: string; draftRevision: number }) => {
    editor = useHtmlAutosave({
      canEdit: true,
      version: { ...file, text, draftRevision },
      onConflict: () => assert.fail('save conflicts with the displayed revision'),
      onSave: async (_html, id, _seal, baseRevision) => {
        assert.equal(id, file.id)
        bases.push(baseRevision)
        return bases.length === 1 ? reply.promise : { ...file, draftRevision: baseRevision + 1 }
      },
      onSaved: saved => displayed.push(saved.draftRevision!),
    })
    return null
  }
  try {
    await act(() => root.render(<Probe text="Original" draftRevision={0} />))
    await act(() => {
      editor.change('Own save')
      editor.flush()
    })
    assert.deepEqual(bases, [0])
    await act(() => root.render(<Probe text="Own save" draftRevision={1} />))
    await act(() => root.render(<Probe text="Newer remote save" draftRevision={2} />))
    await act(() => { reply.resolve({ ...file, draftRevision: 1 }) })
    assert.equal(editor!.draft, 'Newer remote save')
    assert.deepEqual(displayed, [])
    await act(() => {
      editor.change('Next edit over remote')
      editor.flush()
    })
    assert.deepEqual(bases, [0, 2])
    assert.deepEqual(displayed, [3])
  } finally {
    await act(() => root.unmount())
    dom.window.close()
    for (const name of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT'] as const) {
      if (globals[name]) Object.defineProperty(globalThis, name, globals[name])
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
