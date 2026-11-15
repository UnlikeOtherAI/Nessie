import { useState } from 'react'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import { PagePreview } from '../../src/components/features/knowledge/PagePreview'
import { PageEditor } from '../../src/components/features/knowledge/PageEditor'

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
  return <div className="h-screen" data-testid="native-docx-body">
    {editing ? <PageEditor screen mode="edit" onCancel={() => setEditing(false)}
      onSubmit={async input => { setBody(input.body ?? ''); setEditing(false) }}
      page={imported} pages={[imported]} spaceName="Documents" /> : <PagePreview screen
      bodyQuery={{ isError: false, isLoading: false, refetch: () => undefined }}
      breadcrumbPages={[]} canWrite onArchive={async () => undefined} onBrowseRoot={() => undefined}
      onEdit={() => setEditing(true)} onOpenHistory={() => undefined} onOpenBreadcrumb={() => undefined}
      onPublish={() => undefined} page={imported} spaceName="Documents" />}
    <output className="sr-only" data-testid="native-docx-saved">{body}</output>
  </div>
}
