import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n.js'
import enGBKnowledgeContent from '../src/i18n/locales/en-GB/knowledgeContent.json'

await initializeLocalization()

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/components/features/knowledge/${relativePath}`, import.meta.url), 'utf8')

const editor = read('PageEditor.tsx')
const form = read('PageEditorForm.tsx')
// The editor and the saving half it shares with the family's note (`usePageAutosave`).
const autosaving = read('PageAutosaveEditor.tsx') + read('usePageAutosave.ts')
const preview = read('PagePreview.tsx')
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const workspace = read('KnowledgeWorkspace.tsx')

test('the page editor is a borderless writing canvas with descriptive placeholders', () => {
  // A family's note says its own words there; every other page asks for a document's title.
  assert.match(form, /placeholder=\{titlePlaceholder \?\? t\('titlePlaceholder'\)\}/)
  assert.equal(enGBKnowledgeContent.titlePlaceholder, 'Give this document a title…')
  assert.match(form, /aria-label=\{t\('documentTitle'\)\}/)
  assert.match(form, /kb-document-title/)
  assert.match(editor, /title=\{editorTitle \?\? \(mode === 'create' \? t\('newDocument'\) : t\('editDocument'\)\)\}/)
  assert.match(editor, /\? t\('publish'\)/)
  assert.match(editor, /label: isDraftSaving \? t\('saving'\) : t\('saveDraft'\)/)
  assert.match(editor, /const isDraftSaving = isSaving && pendingAction === 'draft'/)
  assert.match(editor,
    /const isPrimarySaving = isCreatePublish \? \(isSaving && pendingAction !== 'draft'\) : isSaving/)
  assert.match(editor, /const shouldPublish = mode === 'create' && createAction === 'publish' && publish\b/)
  assert.match(editor, /publishOnCreate\.current = false\s+const form = [^\n]+\s+if [^\n]+form\.requestSubmit\(\)/)
  assert.match(editor,
    /const publish = publishOnCreate\.current\s+publishOnCreate\.current = true\s+void save\(publish\)/)
  assert.match(editor, /createAction = 'publish'/)
  assert.match(styles, /\.kb-reader,\s*\.kb-editor-body\s*\{[^}]*container-type: inline-size/)
  assert.match(form, /className="[^"]*kb-editor-body/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*font-size: clamp\(1\.5rem, 8cqi, 4rem\)/)
  assert.match(styles, /\.kb-document-title\s*\{[^}]*overflow-wrap: anywhere/)
  assert.doesNotMatch(editor + form + autosaving, /Create page|New page|Edit page/)
  assert.match(form, /placeholder=\{t\('editorPlaceholder'\)\}/)
  assert.match(form, /placeholder=\{committedLabels\.length \? t\('addAnotherLabel'\) : t\('addLabels'\)\}/)
  assert.doesNotMatch(form, /label="Title"|label="Summary"|label="Body"/)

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
  for (const icon of ['bold', 'italic', 'heading', 'list', 'listOrdered', 'quote', 'code', 'fileCode', 'link']) {
    assert.match(toolbar, new RegExp(`name="${icon}"`))
  }
  assert.doesNotMatch(toolbar, /label="🔗"|label="❝"|label="\{ \}"/)
})

test('new pages can choose only an existing folder as their parent', () => {
  assert.match(form, /aria-label=\{t\('folder'\)\}/)
  assert.match(form, /page\.kind === 'folder'/)
  assert.match(form, /parentOptions\(pages\)/)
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

test('archiving returns to the parent only when the deleted page is in the open path', () => {
  const hooks = read('../../../facades/knowledge/hooks.ts')
  const mutations = read('useKnowledgeMutations.ts')
  assert.match(hooks,
    /useArchiveKnowledgePage[\s\S]*?api\.delete\(`\/api\/v1\/knowledge\/pages\/\$\{input\.pageId\}`\)/)
  assert.match(mutations,
    /if \(pageIndex >= 0\) \{\s*browseTo\(currentPath\.slice\(0, pageIndex\)\)\s*closeOverlays\(\)/)
  assert.doesNotMatch(mutations, /pageIndex >= 0 \? currentPath\.slice\(0, pageIndex\) : \[\]/)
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
  assert.match(editor, /mode === 'create' && createAction === 'publish'[\s\S]*?\? t\('publish'\)/)
  // A submitting scope (platform skills) keeps its explicit save; Documents autosave.
  assert.match(editor, /: t\(page\?\.kind === 'folder' \? 'save' : 'saveVersion'\)/)
})

test('an open Documents page autosaves and mints its version on Publish, Name this version or leaving', () => {
  const pane = read('KnowledgeEditorPane.tsx')
  assert.match(pane, /<PageEditor\s+autosave/)
  assert.match(editor, /props\.autosave && mode === 'edit' && page && page\.kind !== 'spreadsheet'/)
  assert.match(autosaving, /useAutosave<PageAutosavePatch>\(send/)
  assert.match(autosaving, /revision: revision\.current/)
  assert.match(autosaving, /KNOWLEDGE_PAGE_REVISION_CONFLICT/)
  assert.match(autosaving, /common\('autosave\.conflict'\)/)
  assert.match(autosaving, /label: t\('nameVersion'\)/)
  assert.match(autosaving, /label: t\('done'\)/)
  assert.doesNotMatch(autosaving, /saveVersion|useDraft|t\('cancel'\)/)
  // Leaving the editor seals what the sitting wrote.
  assert.match(autosaving, /if \(unsealed\.current\) sealOnLeave\.current\(\)/)
  assert.equal(enGBKnowledgeContent.nameVersion, 'Name this version…')
})

test('the open folder expands into the next column of the Finder', () => {
  // The page hierarchy used to be a disclosure tree inside the navy sidebar.
  // With the sidebar gone, walking into a folder is what opens the next
  // column — one browser, not a tree beside it (browser-ui.md §4, Rejected).
  // The level derivation lives in useFinderLevels.ts; opening stays in the Finder.
  const levels = read('finder/useFinderLevels.ts')
  assert.match(levels, /key: `folder:\$\{folder\.id\}`/)
  assert.match(levels, /parentPageId: folder\.id/)
  const finder = read('finder/DocumentsFinder.tsx')
  const opening = read('finder/useFinderPageOpening.tsx')
  assert.match(finder, /useFinderLevels/)
  assert.match(finder, /useFinderPageOpening/)
  assert.match(opening, /navigation\.browseTo\(\[\.\.\.prefix, page\.id\]\)/)
  assert.match(opening, /dispatch\(\{ columnKey: `folder:\$\{page\.id\}`, type: 'enterColumn' \}\)/)
})
