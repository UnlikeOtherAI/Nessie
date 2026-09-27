import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (relativePath: string): string =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('document and file details expose attachments inline with list and grid layouts', () => {
  const attachments = source('../src/components/features/knowledge/AttachmentsDrawer.tsx')
  const preview = source('../src/components/features/knowledge/PagePreview.tsx')
  const file = source('../src/components/features/knowledge/FileNodeViewer.tsx')

  assert.match(preview, /<AttachmentsDrawer[\s\S]*?inline/)
  assert.match(file, /<AttachmentsDrawer[\s\S]*?inline/)
  assert.match(attachments, /'grid' \| 'list'/)
  assert.match(attachments, /t\('addAttachment'\)/)
  assert.match(attachments, /attachmentThumbnailPath/)
  assert.match(attachments, /useAttachmentViewer/)
  assert.match(attachments, /t\('downloadAttachmentNamed', \{ filename: attachment\.filename \}\)/)
  assert.match(attachments, /t\('deleteAttachmentNamed', \{ filename: attachment\.filename \}\)/)
})

test('document sections use matching headings inline below the body', () => {
  const attachments = source('../src/components/features/knowledge/AttachmentsDrawer.tsx')
  const comments = source('../src/components/features/knowledge/comments/CommentsSection.tsx')
  const preview = source('../src/components/features/knowledge/PagePreview.tsx')

  assert.match(
    attachments,
    /<SectionLabel as="h2"[^>]*size="2xs">\s*\{t\('attachmentsCount', \{ count: attachments\.length \}\)\}/,
  )
  assert.match(comments, /<SectionLabel as="h2"[^>]*size="2xs">\{t\('comments'\)\}/)
  assert.match(preview, /<AttachmentsDrawer[\s\S]*?<CommentsSection/)
  assert.doesNotMatch(preview, /id="knowledge-document-tabpanel-attachments" role="tabpanel"/)
})

test('document terminology is consistent across creation and document actions', () => {
  const editor = source('../src/components/features/knowledge/PageEditor.tsx')
  const preview = source('../src/components/features/knowledge/PagePreview.tsx')
  const review = source('../src/components/features/knowledge/ReviewPanel.tsx')
  const createLink = source('../src/components/features/knowledge/wikilink/WikilinkCreateConfirm.tsx')

  assert.match(editor, /t\('saveDraft'\)/)
  assert.match(editor, /t\('publish'\)/)
  assert.match(editor, /t\('newDocument'\)/)
  assert.match(preview, /t\('archiveDocument'\)/)
  assert.match(preview, /t\('moreDocumentActions'\)/)
  assert.match(review, /t\('publish'\)/)
  assert.match(createLink, /t\('wikilink\.createDocument', \{ title \}\)/)
})
