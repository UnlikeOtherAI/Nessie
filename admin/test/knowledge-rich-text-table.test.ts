import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { JSDOM } from 'jsdom'
import { knowledgeTableKit } from '../src/components/features/knowledge/knowledge-table.js'

const content = '<h1>Saved research</h1><table onclick="window.bad=1"><tbody><tr>'
  + '<th>Decision</th><th>Check first</th></tr><tr><td><strong>Installation</strong></td>'
  + '<td>Heat-loss survey</td></tr></tbody></table><p><a href="https://example.com">Sources</a></p>'
  + '<script>window.bad=1</script><p><a href="javascript:alert(1)">Unsafe link</a></p>'

for (const editable of [false, true]) {
  test(`stored research tables retain cells and safe rich text with editable=${editable}`, () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
    const globals = { document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
      requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
      cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window) }
    const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    let editor: Editor | undefined
    let reopened: Editor | undefined
    try {
      const options = { editable, extensions: [StarterKit, knowledgeTableKit] }
      editor = new Editor({ ...options, content })
      const cells = () => [...editor!.view.dom.querySelectorAll('td')].map((cell) => cell.textContent)
      assert.deepEqual(cells(), ['Installation', 'Heat-loss survey'])
      assert.equal(editor.view.dom.querySelectorAll('th').length, 2)
      assert.equal(editor.view.dom.querySelector('strong')?.textContent, 'Installation')
      assert.equal(editor.view.dom.querySelector('a')?.getAttribute('href'), 'https://example.com')
      assert.equal(editor.view.dom.querySelectorAll('script, [onclick], a[href^="javascript:"]').length, 0)
      if (editable) editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Verified next step.</p>')
      const saved = editor.getHTML()
      reopened = new Editor({ ...options, content: saved })
      assert.deepEqual([...reopened.view.dom.querySelectorAll('td')].map((cell) => cell.textContent), cells())
      if (editable) assert.match(reopened.view.dom.textContent ?? '', /Verified next step/)
    } finally {
      reopened?.destroy()
      editor?.destroy()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    }
  })
}
