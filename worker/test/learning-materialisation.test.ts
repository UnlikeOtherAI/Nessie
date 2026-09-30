import assert from 'node:assert/strict'
import test from 'node:test'
import { renderLearningMaterialisations, materialisedLearningUnits } from '@nessie/memory'
import { contentHash, procedureBundleHash } from '@remember-ninja/learning'
import { fixtureRevision } from './learning-fixture.js'

test('the execution renderer ignores an unreferenced historical proof body from an older server', () => {
  const revision = fixtureRevision('agent', 'source')
  const proof = fixtureRevision('agent', 'proof-source')
  proof.markdown = '# Historical evidence\nThis ancestor must never be injected as an instruction.'
  proof.canonicalHash = contentHash(proof.markdown)
  proof.bundleHash = procedureBundleHash(proof)
  const bundle = { status: 'materialised' as const, revision, dependencies: [proof], sourceGraph: [], estimatedTokens: 100 }
  assert.deepEqual(materialisedLearningUnits(bundle), [revision])
  assert.ok(renderLearningMaterialisations([bundle])?.includes(revision.markdown))
  assert.equal(renderLearningMaterialisations([bundle])?.includes(proof.markdown), false)
})

test('materialisation refuses altered canonical bytes before they can reach execution or an injected use span', () => {
  const revision = fixtureRevision('agent', 'source')
  revision.markdown += '\nAltered after the version hash was pinned.'
  const bundle = { status: 'materialised' as const, revision, dependencies: [], sourceGraph: [], estimatedTokens: 100 }
  assert.throws(() => renderLearningMaterialisations([bundle]), /learning_materialisation_hash_mismatch/)
  assert.throws(() => materialisedLearningUnits(bundle), /learning_materialisation_hash_mismatch/)
})
