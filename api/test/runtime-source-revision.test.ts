import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveRuntimeSourceRevision } from '../src/lib/runtime-source-revision.js'

test('runtime source revision accepts only a complete server image revision', () => {
  const revision = '584a5d1a68e7011949a5d0dcb15c031ab8a48c93'
  assert.equal(resolveRuntimeSourceRevision({ NESSIE_SOURCE_REVISION: revision }), revision)
  assert.equal(resolveRuntimeSourceRevision({ NESSIE_SOURCE_REVISION: ` ${revision}\n` }), revision)
  for (const value of ['', 'main', revision.slice(0, 12), revision.toUpperCase(), `${revision}junk`]) {
    assert.equal(resolveRuntimeSourceRevision({ NESSIE_SOURCE_REVISION: value }), null)
  }
  assert.equal(resolveRuntimeSourceRevision({}), null)
  assert.equal(resolveRuntimeSourceRevision({ GITHUB_SHA: revision, SOURCE_REVISION: revision }), null)
})
