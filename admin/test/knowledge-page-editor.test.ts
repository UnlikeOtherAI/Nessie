import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n.js'
import enGBKnowledgeContent from '../src/i18n/locales/en-GB/knowledgeContent.json'

await initializeLocalization()

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/components/features/knowledge/${relativePath}`, import.meta.url), 'utf8')

const editor = read('PageEditor.tsx')
const preview = read('PagePreview.tsx')
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const workspace = read('KnowledgeWorkspace.tsx')

test('the page editor is a borderless writing canvas with descriptive placeholders', () => {
  assert.match(editor, /placeholder=\{t\('titlePlaceholder'\)\}/)
  assert.equal(enGBKnowledgeContent.titlePlaceholder, 'Give this document a title…')
  assert.match(editor, /aria-label=\{t\('documentTitle'\)\}/)
  assert.match(editor, /kb-document-title/)
  assert.match(editor, /title=\{editorTitle \?\? \(mode === 'create' \? t\('newDocument'\) : t\('editDocument'\)\)\}/)
  assert.match(editor, /\? t\('publish'\)/)
  assert.match(editor, /label: pending \? t\('saving'\) : t\('saveDraft'\)/)
  assert.match(editor, /mode === 'create' && createAction === 'publish' && publishOnCreate\.current/)
  assert.match(editor, /createAction = 'publish'/)
  assert.match(styles, /\.kb-reader,\s*\.kb-editor-body\s*\{[^}]*container-type: inline-size/)
  assert.match(editor, /className="[^"]*kb-editor-body/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*font-size: clamp\(1\.5rem, 8cqi, 4rem\)/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*overflow-wrap: anywhere/)
  assert.doesNotMatch(editor, /Create page|New page|Edit page/)
  assert.match(editor, /placeholder=\{t\('editorPlaceholder'\)\}/)
  assert.match(editor, /placeholder=\{committedLabels\.length \? t\('addAnotherLabel'\) : t\('addLabels'\)\}/)
  assert.doesNotMatch(editor, /label="Title"|label="Summary"|label="Body"/)

  const richText = read('RichTextEditor.tsx')
  assert.doesNotMatch(richText, /kb-editor[^\n]*rounded[^\n]*border/)
})

test('document title uses self-hosted Source Serif 4 and the rich-text toolbar uses channel-style icon controls', () => {
  const toolbar = readFileSync(new URL('../src/components/shared/markdown-editor/RichTextToolbar.tsx', import.meta.url), 'utf8')
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  assert.match(main, /import '@fontsource-variable\/source-serif-4\/wght\.css'/)
  assert.match(styles, /--font-family-document-title: 'Source Serif 4 Variable', Georgia, 'Times New Roman', serif/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*font-family: var\(--font-family-document-title\)/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*font-weight: 400/)
  assert.match(preview, /<h1 className="kb-document-title mt-3">/)
  assert.match(toolbar, /admin-compose-action flex h-7 w-7/)
  for (const icon of ['faBold', 'faItalic', 'faHeading', 'faListUl', 'faListOl', 'faQuoteLeft', 'faCode', 'faFileCode', 'faLink']) {
    assert.match(toolbar, new RegExp(`\\b${icon}\\b`))
  }
  assert.doesNotMatch(toolbar, /label="🔗"|label="❝"|label="\{ \}"/)
})

test('new pages can choose only an existing folder as their parent', () => {
  assert.match(editor, /aria-label=\{t\('folder'\)\}/)
  assert.match(editor, /page\.kind === 'folder'/)
  assert.match(editor, /parentOptions\(pages\)/)
  assert.match(editor, /parentPageId: mode === 'create' \|\| locationEditable \? draftParentPageId : undefined/)
  assert.match(editor, /locationEditable = false/)
  assert.match(workspace, /<KnowledgeEditorPane/)
  assert.match(read('KnowledgeEditorPane.tsx'), /pages=\{pages\}/)
  // "Documents", not "Pages": the section, the root row and the editor's
  // breadcrumb all say the word the owner uses.
  assert.match(workspace, /spaceName=\{spaceDisplayName\}/)
})

test('an open document is a leaf without creation or child-page UI', () => {
  assert.doesNotMatch(preview, /new-sub-page|Sub-pages|No sub-pages|onCreateChild|subPages/)
})

test('published pages use a three-dot actions menu instead of redundant publication UI', () => {
  assert.match(preview, /icon: 'ellipsis'/)
  assert.match(preview, /kind: 'menu'/)
  assert.match(preview, /label: t\('history'\)/)
  assert.match(preview, /label: t\('archiveDocument'\)/)
  assert.match(preview, /page\.status !== 'published'/)
  assert.doesNotMatch(preview, /<Pill[^>]*>[\s\S]*?published[\s\S]*?<\/Pill>/)
})

test('archiving a page uses the existing endpoint and returns to its parent', () => {
  const hooks = read('../../../facades/knowledge/hooks.ts')
  const mutations = read('useKnowledgeMutations.ts')
  assert.match(hooks, /apiClient\.delete<KnowledgePageRecord>/)
  assert.match(mutations, /const nextPath = pageIndex >= 0 \? currentPath\.slice\(0, pageIndex\) : \[\]/)
  assert.match(mutations, /browseTo\(nextPath\)/)
})

test('the document preview shows a clickable breadcrumb trail from its space', () => {
  assert.match(preview, /aria-label=\{t\('pageBreadcrumbs'\)\}/)
  assert.match(preview, /onClick=\{onBrowseRoot\}/)
  assert.match(preview, /onOpenBreadcrumb\(breadcrumb\.id\)/)
  assert.match(preview, /aria-current="page"/)
})

test('saving follows a parent changed in the editor location picker', () => {
  const mutations = read('useKnowledgeMutations.ts')
  assert.match(mutations, /const parentPageId = input\.parentPageId \?\? null/)
  assert.match(mutations, /openPagePath\(\[\.\.\.parentPath, created\.id\]\)/)
})

test('new documents can be published in the create flow while drafts stay unpublished', () => {
  const mutations = read('useKnowledgeMutations.ts')
  assert.match(editor, /onSubmit: \(input: SavePageInput, publish\?: boolean\)/)
  assert.match(mutations, /async \(input: SavePageInput, publish = false\)/)
  assert.match(mutations, /publishPage: \(pageId\) => publishPageMutation\.mutateAsync\(\{ pageId \}\)/)
  assert.match(read('recoverable-page-save.ts'), /if \(input.publish\) await input.publishPage\(saved.page.id\)/)
  assert.match(editor, /mode === 'create' && createAction === 'publish'[\s\S]*?\? t\('publish'\)/)
  assert.match(editor, /: t\(page\?\.kind === 'folder' \? 'save' : 'saveVersion'\)/)
})

test('the open folder expands into the next column of the Finder', () => {
  // The page hierarchy used to be a disclosure tree inside the navy sidebar.
  // With the sidebar gone, walking into a folder is what opens the next
  // column — one browser, not a tree beside it (browser-ui.md §4, Rejected).
  const finder = read('finder/DocumentsFinder.tsx')
  assert.match(finder, /key: `folder:\$\{folder\.id\}`/)
  assert.match(finder, /parentPageId: folder\.id/)
  assert.match(finder, /browseTo\(\[\.\.\.prefix, page\.id\]\)/)
  assert.match(finder, /dispatch\(\{ columnKey: `folder:\$\{page\.id\}`, type: 'enterColumn' \}\)/)
})
