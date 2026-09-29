import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (relativePath: string): string =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('Tree detail omits its redundant Back while other Finder views retain it', () => {
  const pane = source('../src/components/features/knowledge/KnowledgeDocumentPane.tsx')
  const workspace = source('../src/components/features/knowledge/KnowledgeWorkspace.tsx')

  // The workspace decides, from the view it also hands the Finder, so the two
  // cannot read the view differently…
  assert.match(workspace, /onBack=\{stacked \|\| view === 'tree' \? undefined : closeDocument\}/)
  // …and the pane hands what it was given to whichever detail it draws.
  assert.doesNotMatch(pane, /view === 'tree'/)
  assert.match(pane, /<FileNodeViewer[\s\S]*?onBack=\{onBack\}/)
  assert.match(pane, /<PagePreview[\s\S]*?onBack=\{onBack\}/)
  assert.match(pane, /<SpreadsheetPane[\s\S]*?onBack=\{onBack\}/)
})

test('file detail keeps attachments in the floating bar and makes Edit primary when available', () => {
  const file = source('../src/components/features/knowledge/FileNodeViewer.tsx')
  const actions = file.slice(file.indexOf('const detailActions'), file.indexOf('\n  ]', file.indexOf('const detailActions')))

  assert.doesNotMatch(file, /<TabBar ariaLabel="File sections"/)
  assert.match(file, /<AttachmentsDrawer[\s\S]*?<CommentsSection/)
  assert.doesNotMatch(actions, /id: 'attachments'/)
  assert.match(actions, /id: 'history'[\s\S]*?title: t\('versionHistory'\)/)
  assert.match(actions, /id: 'upload-version'[\s\S]*?title: t\('uploadNewVersion'\)/)
  assert.match(actions, /id: 'add-attachment'[\s\S]*?label: t\('addAttachment'\)/)
  assert.match(actions, /id: 'edit-markdown'[\s\S]*?primary: true/)
  assert.match(actions, /id: 'download'[\s\S]*?primary: !\(canWrite && markdownPreview/)
  assert.match(file, /bottomActions=\{detailActions\}/)
})

test('document detail keeps attachments in the floating bar and makes Edit primary', () => {
  const preview = source('../src/components/features/knowledge/PagePreview.tsx')
  const actions = preview.slice(preview.indexOf('const detailActions'), preview.indexOf('\n  ]', preview.indexOf('const detailActions')))

  assert.doesNotMatch(preview, /<TabBar ariaLabel="Document sections"/)
  assert.match(preview, /<AttachmentsDrawer[\s\S]*?<CommentsSection/)
  assert.doesNotMatch(actions, /id: 'attachments'/)
  assert.match(actions, /id: 'history'[\s\S]*?title: t\('versionHistory'\)/)
  assert.match(actions, /id: 'add-attachment'[\s\S]*?label: t\('addAttachment'\)/)
  assert.match(actions, /id: 'edit'[\s\S]*?primary: true/)
  assert.match(actions, /id: 'publish'[\s\S]*?onSelect: onPublish/)
  assert.match(preview, /bottomActions=\{detailActions\}/)
})
