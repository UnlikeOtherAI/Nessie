import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { JSDOM } from 'jsdom'
import { knowledgeTableKit } from '../src/components/features/knowledge/knowledge-table.js'
import { KnowledgeImage } from '../src/components/features/knowledge/knowledge-image.js'

const src = 'data:image/png;base64,iVBORw0KGgo='
const html = `<h1>Imported plan</h1><ul><li>Review</li></ul><table><tr><td>Owner</td></tr></table>`
  + `<p>Reference</p><img src="${src}" alt="Plan"/><img src="https://tracker.example/private"/>`
  + '<img src="data:image/svg+xml;base64,PHN2Zy8+" onerror="window.bad=1"/>'

test('native images retain structure through HTML edits and agent Markdown round trips without remote image requests', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
  const globals = { document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window) }
  const previous = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let editor: Editor | undefined
  let reopened: Editor | undefined
  try {
    const extensions = [StarterKit, knowledgeTableKit, KnowledgeImage, Markdown]
    editor = new Editor({ extensions, content: html })
    assert.equal(editor.view.dom.querySelectorAll('img').length, 1)
    assert.equal(editor.view.dom.querySelector('img')?.getAttribute('src'), src)
    editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Edited in Nessie.</p>')
    const saved = editor.getHTML()
    reopened = new Editor({ extensions, content: saved })
    assert.equal(reopened.view.dom.querySelectorAll('img').length, 1)
    assert.equal(reopened.view.dom.querySelector('h1')?.textContent, 'Imported plan')
    assert.equal(reopened.view.dom.querySelector('td')?.textContent, 'Owner')
    const markdown = editor.getMarkdown()
    assert.match(markdown, /!\[Plan\]\(data:image\/png;base64,/)
    reopened.commands.setContent(reopened.markdown!.parse(markdown))
    assert.equal(reopened.view.dom.querySelector('img')?.getAttribute('src'), src)
    assert.equal(reopened.view.dom.querySelector('li')?.textContent, 'Review')
    assert.match(reopened.getHTML(), /Edited in Nessie/)
  } finally {
    reopened?.destroy(); editor?.destroy()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
