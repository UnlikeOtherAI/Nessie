import { useState } from 'react'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { DocxImportNotice } from '../../src/components/features/knowledge/DocxImportNotice'
import { RichTextContent } from '../../src/components/features/knowledge/RichTextContent'
import { RichTextEditor } from '../../src/components/features/knowledge/RichTextEditor'

const canvas = document.createElement('canvas')
canvas.width = 360; canvas.height = 100
const drawing = canvas.getContext('2d')!
drawing.fillStyle = '#edf4ee'; drawing.fillRect(0, 0, 360, 100)
drawing.fillStyle = '#276b46'; drawing.fillRect(24, 36, 312, 8)
for (const x of [32, 180, 328]) {
  drawing.beginPath(); drawing.arc(x, 40, 9, 0, 2 * Math.PI); drawing.fill()
}
drawing.font = '14px sans-serif'; drawing.fillText('Draft', 18, 78)
drawing.fillText('Review', 156, 78); drawing.fillText('Share', 310, 78)
const image = canvas.toDataURL('image/png')
const initialBody = `<h1>Autumn project plan</h1><p>A short plan for the next release.</p><ul><li>Review the draft</li><li>Share the final plan</li></ul><table><tbody><tr><th><p>Task</p></th><th><p>Owner</p></th></tr><tr><td><p>Review</p></td><td><p>Alex</p></td></tr></tbody></table><p>Reference image</p><img src="${image}" alt="Project mark"/><p>Ready for the team.</p>`

/** Same native reader/editor and original-file notice used by Documents and its standalone window. */
export const DocxFixture = ({ page }: { page: KnowledgePageRecord }) => {
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(initialBody)
  const imported = { ...page, title: 'Autumn project plan', kind: 'document' as const,
    metadata: { docxImport: true, docxOriginalFilename: 'Autumn plan.docx' },
    latestVersion: { ...page.latestVersion!, body } }
  return <main className="min-h-screen bg-[color:var(--main)] px-5 py-8 text-[color:var(--tx)] sm:px-12">
    <div className="mx-auto max-w-4xl">
      <header className="flex items-center justify-between gap-3 border-b border-[color:var(--sep)] pb-4">
        <h1 className="text-xl font-semibold">Autumn project plan</h1>
        <button className="admin-button admin-button-secondary" onClick={() => setEditing(value => !value)} type="button">
          {editing ? 'Save' : 'Edit'}
        </button>
      </header>
      <DocxImportNotice page={imported} />
      <div className="mt-6" data-testid="native-docx-body">
        {editing ? <RichTextEditor onChange={setBody} value={body} /> : <RichTextContent canCreate={false} html={body} />}
      </div>
      <output className="sr-only" data-testid="native-docx-saved">{body}</output>
    </div>
  </main>
}
