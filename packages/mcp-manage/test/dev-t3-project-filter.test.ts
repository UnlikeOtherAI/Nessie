import test from 'node:test'
import assert from 'node:assert/strict'
import { DevT3Client } from '../src/dev-t3-client.js'
import { canonicalRepositoryMismatch } from '../src/github-repository.js'

test('canonicalRepositoryMismatch only excludes well-formed different host/owner/repo keys', () => {
  const erp = { host: 'github.com', owner: 'UnlikeOtherAI', repository: 'ERP' }
  assert.equal(canonicalRepositoryMismatch('github.com/unlikeotherai/erp', erp), false)
  assert.equal(canonicalRepositoryMismatch('GitHub.com/UnlikeOtherAI/ERP.git', erp), false)
  assert.equal(canonicalRepositoryMismatch('github.com/unlikeotherai/kelpie', erp), true)
  assert.equal(canonicalRepositoryMismatch('forge.example.com/unlikeotherai/erp', erp), true)
  // Approved Forgejo hosts may carry an explicit port that T3 strips from canonicalKey.
  const ported = { host: 'forge.example.com:3000', owner: 'Demo', repository: 'App' }
  assert.equal(canonicalRepositoryMismatch('forge.example.com/demo/app', ported), false)
  assert.equal(canonicalRepositoryMismatch('forge.example.com/demo/other', ported), true)
  // Missing, null or non-canonical keys fail open so callers verify via t3_project_read.
  assert.equal(canonicalRepositoryMismatch(null, erp), false)
  assert.equal(canonicalRepositoryMismatch(undefined, erp), false)
  assert.equal(canonicalRepositoryMismatch('', erp), false)
  assert.equal(canonicalRepositoryMismatch('local:/Users/example/erp', erp), false)
  assert.equal(canonicalRepositoryMismatch('https://github.com/unlikeotherai/kelpie', erp), false)
  assert.equal(canonicalRepositoryMismatch('github.com:443/unlikeotherai/kelpie', erp), false)
  assert.equal(canonicalRepositoryMismatch('github.com/group/sub/repo', erp), false)
  // Multiple expected repositories match any entry.
  const both = [erp, { host: 'github.com', owner: 'UnlikeOtherAI', repository: 'Nessie' }]
  assert.equal(canonicalRepositoryMismatch('github.com/unlikeotherai/nessie', both), false)
  assert.equal(canonicalRepositoryMismatch('github.com/unlikeotherai/kelpie', both), true)
  assert.equal(canonicalRepositoryMismatch('github.com/unlikeotherai/kelpie', []), false)
})

test('projects and projectPreview pre-filter via canonicalKey without leaking repositoryIdentity', async () => {
  const rawProjects = [
    { id: 'match', title: 'ERP', repositoryIdentity: { canonicalKey: 'github.com/unlikeotherai/erp' } },
    { id: 'other', title: 'Secret', repositoryIdentity: { canonicalKey: 'github.com/other-org/private-repo' } },
    { id: 'missing', title: 'Scratch' },
    { id: 'unfamiliar', title: 'Custom', repositoryIdentity: { canonicalKey: 'local:/tmp/repo' } },
  ]
  const client = new DevT3Client(async (tool) => {
    assert.equal(tool, 't3_project_list')
    return { isError: false, content: [], structuredContent: { projects: rawProjects, nextCursor: null } }
  }, async () => {})

  const expected = { host: 'github.com', owner: 'UnlikeOtherAI', repository: 'ERP' }
  const listed = await client.projects(expected)
  assert.equal(listed.length, 4, 'preserves full project count for truncation checks')
  assert.deepEqual(listed, [
    { id: 'match', title: 'ERP' },
    { id: 'other', title: 'Secret', repositoryMismatch: true },
    { id: 'missing', title: 'Scratch' },
    { id: 'unfamiliar', title: 'Custom' },
  ])
  assert.ok(!JSON.stringify(listed).includes('private-repo'), 'foreign canonicalKey never leaves DevT3Client')

  const preview = await client.projectPreview([expected])
  assert.equal(preview.projectsTruncated, false)
  assert.deepEqual(preview.projects, listed)

  // Calling without expected preserves the exact minimal shape with no mismatch flag.
  const unfiltered = await client.projects()
  assert.deepEqual(unfiltered, rawProjects.map(({ id, title }) => ({ id, title })))
})
