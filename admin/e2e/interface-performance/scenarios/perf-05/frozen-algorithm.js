import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'

export const frozenRevision = '95fa0a3860ed4042a13acb3bb8db8541eb920fee'
const sources = [
  ['packages/runtime/src/run-disclosure.ts', 'c6949952c1dfde053b649d3a1bbc409ef0e083db'],
  ['packages/team-admin/src/message-unread.ts', 'e1e57fede181cd5b6118c786604ea83b3a934fef'],
  ['packages/team-admin/src/channel-records.ts', 'e6c52f8b917f02156d2c67038150010b25a5e1dc'],
]

/**
 * Execute the named old metadata/basis algorithm directly from frozen Git
 * source. Disclosure/mail authority leaves deliberately use the current
 * canonical predicate: this is historical query-shape evidence, not a frozen
 * application build or historical HTTP latency/authorization claim.
 */
export const loadFrozenRunAlgorithm = async () => {
  const provenance = []
  const modules = []
  for (const [sourcePath, expectedBlob] of sources) {
    const blob = execFileSync('git', ['rev-parse', `${frozenRevision}:${sourcePath}`], { encoding: 'utf8' }).trim()
    assert.equal(blob, expectedBlob, 'The historical reader must come from the frozen admitted tree')
    const source = execFileSync('git', ['show', `${frozenRevision}:${sourcePath}`], { encoding: 'utf8' })
    const owner = sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1)
    const executable = stripTypeScriptTypes(source, { mode: 'strip' }).replace(
      /from\s+(['"])([^'"]+)\1/g,
      (_match, _quote, specifier) => {
        const target = specifier.startsWith('./')
          ? new URL(`../../../../../${owner}${specifier.slice(2).replace(/\.js$/, '.ts')}`, import.meta.url).href
          : import.meta.resolve(specifier)
        return `from ${JSON.stringify(target)}`
      },
    )
    provenance.push({ sourcePath, gitBlob: blob, sourceSha256: createHash('sha256').update(source).digest('hex') })
    modules.push(await import(`data:text/javascript;base64,${Buffer.from(executable).toString('base64')}`))
  }
  return {
    read: modules[0].canUserReadRunDerivedRecord,
    unread: modules[1].loadUnreadCountsByThread,
    recency: modules[2].loadLastMessageAtByThread,
    provenance: { revision: frozenRevision, sources: provenance,
      proof: 'frozen-95fa-run-metadata-basis-and-channel-query-algorithms-with-current-canonical-imports' },
  }
}
