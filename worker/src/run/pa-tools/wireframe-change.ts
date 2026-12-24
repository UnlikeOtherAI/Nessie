import { validateWireframePackage } from '@nessie/knowledge'
import { applyPackageDelta, type DocumentPackage, type PackageDelta } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { readWrittenFiles } from './written-files.js'

type Edit = PackageDelta & { files: string }

/** What one call asks for: its whole files first, then the changes within files. */
const operationsOf = (edit: Edit): PackageDelta['operations'] => {
  const { before, files } = readWrittenFiles(edit.files)
  if (before.trim()) throw new Error('In files, the line before each file is === and its path: === content/pages/home.yaml')
  const operations = [...files.map((file) => ({ type: 'write_file' as const, ...file })), ...edit.operations]
  if (operations.length === 0) throw new Error('Give files, operations, or both')
  return operations
}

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
 * correction. A model that sends everything again is served as well.
 */
export const changeToSave = (
  { pageDrafts, toolCallId }: Pick<BuiltinToolRuntimeContext, 'pageDrafts' | 'toolCallId'>,
  page: { id: string; revision?: number }, content: DocumentPackage, edit: Edit,
): PackageDelta => {
  const { revision } = edit
  const operations = operationsOf(edit)
  // Somebody saved in between: the save itself says so.
  if (page.revision !== revision) return { revision, operations }
  const kept = pageDrafts?.kept(page.id, revision)
  const attempts = [...(kept ? [[...kept, ...operations]] : []), operations]
    .map((all) => ({ revision, operations: all }))
  const refusals: { applies: boolean; delta: PackageDelta; error: unknown }[] = []
  for (const delta of attempts) {
    const refusal = refusalOf(content, delta)
    if (!refusal) return delta
    refusals.push({ ...refusal, delta })
  }
  const written = refusals.find((refusal) => refusal.applies)
  if (!written || !pageDrafts) throw refusals[0]!.error
  pageDrafts.keep(toolCallId, page.id, written.delta)
  const reason = written.error instanceof Error ? written.error.message : 'The wireframe cannot be drawn'
  throw new Error(`${reason}\nNothing is saved yet, and everything you wrote is kept. Save again with only the `
    + 'correction: an edit_file for the wrong text, or the one file written anew.')
}
