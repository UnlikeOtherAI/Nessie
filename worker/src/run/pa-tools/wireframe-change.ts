import { validateWireframePackage, withoutEmptyStart } from '@nessie/knowledge'
import { applyPackageDelta, settleNodeLines, type DocumentPackage, type PackageDelta } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { readWrittenFiles } from './written-files.js'

type Edit = PackageDelta & { files: string }
type Operation = PackageDelta['operations'][number]

/** The text a change brings, with every node written the way YAML reads it. */
const settled = (operation: Operation): Operation => 'content' in operation
  ? { ...operation, content: settleNodeLines(operation.content) }
  : operation.type === 'edit_file' ? { ...operation, replace: settleNodeLines(operation.replace) } : operation

/**
 * What one call asks for: its whole files first, then the changes within files.
 * A model that writes a file anew often repeats the old correction beside it.
 * The new text has no such words, so that change is `unused` and stops nothing.
 */
const operationsOf = (edit: Edit): { operations: PackageDelta['operations']; unused: string[] } => {
  const { before, files } = readWrittenFiles(edit.files)
  if (before.trim()) throw new Error('In files, the line before each file is === and its path: === content/pages/home.yaml')
  const written = new Map(files.map((file) => [file.path, file.content]))
  const unused: string[] = []
  const changes = edit.operations.filter((operation) => {
    const text = operation.type === 'edit_file' ? written.get(operation.path) : undefined
    if (operation.type !== 'edit_file' || text === undefined) return true
    if (!text.includes(operation.find)) { unused.push(operation.find); return false }
    written.set(operation.path, text.replace(operation.find, () => operation.replace))
    return true
  })
  const operations = [...files.map((file) => ({ type: 'write_file' as const, ...file })), ...changes].map(settled)
  if (operations.length === 0) throw new Error('Give files, operations, or both')
  return { operations, unused }
}

const pathOf = (operation: Operation): string => 'path' in operation ? operation.path : operation.type

/** Why this change cannot be saved, or null when it can. */
const refusalOf = (content: DocumentPackage, delta: PackageDelta): { applies: boolean; error: unknown } | null => {
  let next: DocumentPackage
  try { next = applyPackageDelta(content, delta) } catch (error) { return { applies: false, error } }
  try { validateWireframePackage(next) } catch (error) { return { applies: true, error } }
  return null
}

/**
 * The change to save. One slip in the YAML of a whole site refuses all of it,
 * so what was written is kept for this run and the next call may hold only the
 * correction. A model that sends everything again is served as well: this call
 * stands alone only when it writes every file that was kept, so that nothing the
 * person was promised is left behind.
 */
export const changeToSave = (
  { pageDrafts }: Pick<BuiltinToolRuntimeContext, 'pageDrafts'>,
  page: { id: string; revision?: number }, content: DocumentPackage, edit: Edit,
): { delta: PackageDelta; unused: string[] } => {
  const { revision } = edit
  const { operations, unused } = operationsOf(edit)
  // Somebody saved in between: the save itself says so.
  if (page.revision !== revision) return { delta: { revision, operations }, unused }
  const kept = pageDrafts?.kept(page.id, revision)
  const paths = new Set(operations.map(pathOf))
  const alone = !kept || kept.every((operation) => paths.has(pathOf(operation)))
  const attempts = [...(kept ? [[...kept, ...operations]] : []), ...(alone ? [operations] : [])]
    .map((all) => ({ revision, operations: all }))
  const refusals: { applies: boolean; delta: PackageDelta; error: unknown }[] = []
  for (const delta of attempts) {
    const whole = withoutEmptyStart(content, delta)
    const refusal = refusalOf(content, whole)
    if (!refusal) return { delta: whole, unused }
    refusals.push({ ...refusal, delta })
  }
  const written = refusals.find((refusal) => refusal.applies)
  if (!pageDrafts || !written && !kept) throw refusals[0]!.error
  if (written) pageDrafts.keep(page.id, written.delta)
  const { error } = written ?? refusals[0]!
  const reason = error instanceof Error ? error.message : 'The wireframe cannot be drawn'
  throw new Error(`${reason}\nNothing is saved yet, and everything you wrote ${written ? '' : 'before this call '}is `
    + 'kept. Save again with only the correction: an edit_file that finds the text as you wrote it, or the one file '
    + 'written anew.')
}
