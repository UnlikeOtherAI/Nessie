import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'

export const frozenRevision = '95fa0a3860ed4042a13acb3bb8db8541eb920fee'
const sourcePath = 'packages/runtime/src/run-disclosure.ts'
const expectedBlob = 'c6949952c1dfde053b649d3a1bbc409ef0e083db'

/**
 * Execute the named old metadata/basis algorithm directly from frozen Git
 * source. Disclosure/mail authority leaves deliberately use the current
 * canonical predicate: this is historical query-shape evidence, not a frozen
 * application build or historical HTTP latency/authorization claim.
 */
export const loadFrozenRunAlgorithm = async () => {
  const blob = execFileSync('git', ['rev-parse', `${frozenRevision}:${sourcePath}`], { encoding: 'utf8' }).trim()
  assert.equal(blob, expectedBlob, 'The historical run reader must come from the frozen admitted tree')
  const source = execFileSync('git', ['show', `${frozenRevision}:${sourcePath}`], { encoding: 'utf8' })
  let executable = stripTypeScriptTypes(source, { mode: 'strip' })
  const authorityLeaves = [
    'disclosure-viewer', 'agent-mailbox-access', 'disclosure-access',
  ]
  for (const name of authorityLeaves) {
    const target = new URL(`../../../../../packages/runtime/src/${name}.ts`, import.meta.url).href
    executable = executable.replaceAll(`'./${name}.js'`, JSON.stringify(target))
  }
  assert.ok(!/from\s+['"]\.\//.test(executable), 'Every runtime value import needs an explicit canonical owner')
  const loaded = await import(`data:text/javascript;base64,${Buffer.from(executable).toString('base64')}`)
  return {
    read: loaded.canUserReadRunDerivedRecord,
    provenance: { revision: frozenRevision, sourcePath, gitBlob: blob,
      sourceSha256: createHash('sha256').update(source).digest('hex'),
      proof: 'frozen-95fa-metadata-basis-algorithm-with-current-canonical-authority-leaves', authorityLeaves },
  }
}
