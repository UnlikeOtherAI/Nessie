import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * The ticket dialog's layout contract (docs/plans/2026-09-21-ticket-comments-
 * attachments-labels/ui.md §5.2), held at the source so a refactor that moves a
 * section cannot pass unnoticed between browser-suite runs.
 *
 * The complaint it answers: Documents rendered below the whole two-column
 * grid, so every label added to the right column pushed it further down. The
 * fix is structural — three groups whose DOM order is the phone order, with
 * Description · Documents · Attachments · Comments in the body group — and
 * `admin/e2e/task-dialog` measures the same thing in a browser.
 */

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

const dialog = read('components/features/projects/kanban/TaskDialog.tsx')
// The right column is its own component, split along the seam the grid draws.
const meta = read('components/features/projects/kanban/TaskDialogMeta.tsx')

const indexIn = (source: string, file: string) => (needle: string): number => {
  const at = source.indexOf(needle)
  assert.notEqual(at, -1, `${file} renders ${needle}`)
  return at
}
const indexOf = indexIn(dialog, 'TaskDialog.tsx')
const metaIndexOf = indexIn(meta, 'TaskDialogMeta.tsx')

test('the form is three groups in phone order: head, meta, body', () => {
  const head = indexOf('className="task-dialog-head"')
  const metaGroup = indexOf('<TaskDialogMeta')
  const body = indexOf('className="task-dialog-body"')
  assert.ok(head < metaGroup && metaGroup < body)
  metaIndexOf('className="task-dialog-meta"')
  assert.match(dialog, /'task-dialog-form'/)
  // No second grid of its own: the geometry lives in styles.css.
  for (const source of [dialog, meta]) {
    assert.doesNotMatch(source, /md:grid-cols-\[1\.7fr_1fr\]/)
    assert.doesNotMatch(source, /md:col-span-2/)
  }
})

test('Documents sits directly under the description, then Attachments, then Comments', () => {
  const body = indexOf('className="task-dialog-body"')
  const description = indexOf('<TaskDescriptionField')
  const documents = indexOf('<TaskDocuments')
  const attachments = indexOf('<TaskAttachmentsSection')
  const comments = indexOf('<TaskCommentsSection')
  assert.ok(body < description && description < documents && documents < attachments && attachments < comments)
})

test('Labels is a field of the meta group, after Column', () => {
  const group = metaIndexOf('className="task-dialog-meta"')
  const column = metaIndexOf('<TaskPlacementField')
  const labels = metaIndexOf('<TaskLabelsField')
  assert.ok(group < column && column < labels)
})

test('the description is the Markdown field, named Description', () => {
  assert.doesNotMatch(dialog, /label="Detail"/)
  const field = read('components/features/projects/kanban/TaskDescriptionField.tsx')
  assert.match(field, /<SectionLabel as="span" size="sm">\{t\('taskDescription\.title'\)\}/)
  assert.match(field, /resolveAttachmentImages/)
})

test('no section in the body draws a bordered box inside the dialog', () => {
  for (const file of ['TaskDocuments.tsx', 'TaskAttachmentsSection.tsx', 'TaskCommentsSection.tsx']) {
    const source = read(`components/features/projects/kanban/${file}`)
    assert.doesNotMatch(source, /rounded-md border border-\[color:var\(--sep\)\] p-3/, `${file} keeps no box`)
  }
})

test('Labels are a tab of Board → Settings, and never a section of the project’s', () => {
  // A label belongs to a board (board-labels-and-attachment-removal.md §8.9).
  const board = read('pages/project/BoardSettingsPage.tsx')
  assert.match(board, /const TABS = \[[^\]]*'labels'[^\]]*\] as const/)
  assert.match(board, /\{ label: t\('taskLabels\.title'\), value: 'labels' \}/)
  assert.match(board, /<LabelsSettingsSection\s+boardId=\{board\.id\}/)
  // The project's Settings has no Labels section and no redirect to one: the
  // retired `?section=labels` degrades to General like any unknown section.
  const project = read('pages/project/ProjectSettingsPage.tsx')
  assert.match(project, /useTabParam\('section', .*PROJECT_SETTINGS_SECTIONS.*'general'/)
  assert.doesNotMatch(project, /<LabelsSettingsSection/)
  assert.doesNotMatch(project, /LegacyLabels|section === 'labels'/)
  const field = read('components/features/projects/kanban/TaskLabelsField.tsx')
  assert.match(field, /\/boards\/\$\{boardId\}\/settings\?tab=labels/)
  assert.doesNotMatch(field, /section=labels/)
  // The field reads and creates on the board, never on the project.
  // …and reads the list when the field is entered, not when the dialog opens
  // (`task-labels-field-lazy.test.tsx` renders it).
  assert.match(field, /useBoardLabels\(projectId, boardId, \{ enabled: entered \}\)/)
  assert.match(meta, /boardId=\{labelsBoardId\}/)
})

test('a card reads a Markdown description as words, not syntax', async () => {
  const { markdownToPlainText } = await import('../src/components/features/projects/kanban/KanbanCard')
  const text = markdownToPlainText(
    '## Plan\n\n- first step\n- **second** with [a link](https://x.test)\n\n![shot](/api/attachments/0d101a5e-e58b-4dc8-b138-64c9d68b1337)',
  ).replace(/\s+/g, ' ').trim()
  assert.equal(text, 'Plan first step second with a link')
})
