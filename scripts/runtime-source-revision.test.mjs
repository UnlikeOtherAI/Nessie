import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../infrastructure/compose/runtime-source-revision.sh', import.meta.url))
const image = 'ghcr.io/unlikeotherai/nessie-app:release-tag'
const resolve = (revision, status = 0) => spawnSync('bash', ['-c', `
set -euo pipefail
docker() {
  [[ "$1" = image && "$2" = inspect && "$3" = --format && "$5" = "$TEST_IMAGE" ]] || return 12
  printf '%s' "$TEST_OCI_REVISION"
  return "$TEST_INSPECT_STATUS"
}
source "$1"
resolve_runtime_source_revision "$2"
`, 'runtime-source-revision', script, image], {
  encoding: 'utf8',
  env: { ...process.env, NESSIE_SOURCE_REVISION: 'f'.repeat(40),
    TEST_IMAGE: image, TEST_OCI_REVISION: revision, TEST_INSPECT_STATUS: String(status) },
})

test('deployment revision comes from the image label rather than its tag or inherited environment', () => {
  const revision = '584a5d1a68e7011949a5d0dcb15c031ab8a48c93'
  const result = resolve(revision)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, revision)
})

test('an unlabelled or malformed image leaves the source revision unknown', () => {
  for (const revision of ['', '<no value>', 'main', '584a5d1a68', 'x'.repeat(40), 'a'.repeat(40) + '\nextra']) {
    const result = resolve(revision)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, '')
  }
})

test('a Docker metadata read failure remains a deployment failure', () => {
  const result = resolve('a'.repeat(40), 2)
  assert.notEqual(result.status, 0)
  assert.equal(result.stdout, '')
})
