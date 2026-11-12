import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { MessageMarkdown } from '../src/components/shared/MessageMarkdown'
import { MarkdownEditor } from '../src/components/shared/markdown-editor/MarkdownEditor'
import { serializeEditorMarkdown } from '../src/components/shared/markdown-editor/markdown-editor-upload'
import { clearBlobCache } from '../src/lib/blob-cache'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { foundationsDom, settle } from './support/admin-foundations-dom'

test('the mounted editor shares the reader image policy without changing stored image Markdown', async t => {
  void createRoot
  const view = foundationsDom()
  const attachment = '/api/attachments/11111111-1111-4111-8111-111111111111'
  const remote = 'https://foreign.example/pixel.png'
  const markdown = `![Unknown author](${remote})\n\n![Agent picture](${remote}?agent=1)\n\n![Uploaded](${attachment})`
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    requests.push(path)
    assert.equal(path, attachment)
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer picture-reader')
    return new Response('image', { headers: { 'content-type': 'image/png' } })
  })
  t.mock.method(URL, 'createObjectURL', () => 'blob:uploaded-image')
  t.mock.method(URL, 'revokeObjectURL', () => undefined)
  const holder: { editor: Editor | null } = { editor: null }
  const capture = (value: Editor | null) => { holder.editor = value }
  try {
    clearBlobCache()
    activateTeamContent({ apiOrigin: 'https://app.example', userId: 'reader', organizationId: 'org', teamId: 'team' })
    await act(async () => {
      view.root.render(h(AuthSessionContext.Provider, { value: { token: 'picture-reader' } as AuthSessionContextValue },
        h('section', { id: 'reader' }, h(MessageMarkdown, { children: markdown, renderInlineText: text => text })),
        h(MarkdownEditor, { ariaLabel: 'Description', value: markdown, onChange: () => undefined, editorRef: capture })))
      await settle()
    })
    await act(async () => { await settle() })
    const doc = view.dom.window.document
    assert.equal(doc.querySelectorAll('#reader [data-testid="blocked-remote-image"]').length, 2)
    assert.equal(doc.querySelectorAll('.tiptap [data-testid="blocked-remote-image"]').length, 2)
    assert.equal(doc.querySelectorAll('img').length, 2, 'only uploaded images are rendered')
    for (const img of doc.querySelectorAll('img')) assert.equal(img.getAttribute('src'), 'blob:uploaded-image')
    assert.deepEqual(requests, [attachment], 'the reader and editor share the attachment read')
    const editor = holder.editor
    assert.ok(editor)
    const saved = serializeEditorMarkdown(editor)
    assert.ok(saved.includes(`![Unknown author](${remote})`))
    assert.ok(saved.includes(`![Agent picture](${remote}?agent=1)`))
    assert.ok(saved.includes(`![Uploaded](${attachment})`))
    const clipboard = new view.dom.window.DOMParser().parseFromString(editor.getHTML(), 'text/html')
    const copiedImages = [...clipboard.querySelectorAll('img')]
    assert.equal(copiedImages.length, 3)
    assert.deepEqual(copiedImages.map(image => image.getAttribute('data-markdown-image-src')),
      [remote, remote + '?agent=1', attachment])
    assert.ok(copiedImages.every(image => !image.hasAttribute('src') && !image.hasAttribute('srcset')),
      'fallback and clipboard HTML cannot bypass the React image policy')
    await act(async () => { editor.commands.setContent(editor.getHTML()); await settle() })
    assert.equal(serializeEditorMarkdown(editor), saved, 'pasting the inert HTML retains each original URL')
    await act(async () => { editor!.commands.setContent(saved, { contentType: 'markdown' }); await settle() })
    assert.equal(serializeEditorMarkdown(editor), saved)
    assert.equal(doc.querySelectorAll('.tiptap [data-testid="blocked-remote-image"]').length, 2)
  } finally {
    const editor = holder.editor
    const destroyed = editor && !editor.isDestroyed
      ? new Promise<void>(resolve => editor.on('destroy', () => resolve())) : Promise.resolve()
    await act(async () => { view.root.render(null) })
    await destroyed
    await view.close(); clearBlobCache(); retireTeamContent()
  }
})
