import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import { importPublicSkills, previewPublicSkillImport } from '../src/services/public-skill-import.js'

const commit = 'a'.repeat(40), body = '# Research\n\nCheck primary evidence before writing.'
const entry = { slug: 'research', name: 'Research', description: 'Answer a question with evidence',
  category: 'Everyday work and planning', origin: 'nessie', source: null,
  documents: [{ path: 'SKILL.md', file: 'skills/research/SKILL.md',
    sha256: createHash('sha256').update(body).digest('hex') }] }
const manifest = { schemaVersion: 1, skills: [entry], apps: [] }
const fetcher = (input: unknown = manifest, mode = '100644', content = body) => {
  const urls: string[] = []
  const accepts: Array<string | null> = []
  const fetch: typeof pinnedFetch = async (url, init) => {
    urls.push(String(url))
    accepts.push(new Headers(init?.headers).get('Accept'))
    const value = String(url).includes('/git/trees/') ? { truncated: false, tree: [
      { path: 'catalog.json', mode: '100644', type: 'blob' },
      { path: 'LICENSE', mode: '100644', type: 'blob' },
      { path: 'skills/research/SKILL.md', mode, type: 'blob' },
    ] } : String(url).endsWith('/catalog.json') ? input : content
    return new Response(typeof value === 'string' ? value : JSON.stringify(value), { status: 200 })
  }
  return { fetch, urls, accepts }
}

test('previews only the approved own repository at an exact commit without returning instruction bodies', async () => {
  const source = fetcher()
  const preview = await previewPublicSkillImport({ commit }, source.fetch)
  assert.equal(preview.skills.length, 1)
  assert.equal('documents' in preview.skills[0]!, false)
  assert.equal(preview.skills[0]!.source.commit, commit)
  assert.equal(preview.skills[0]!.source.repository, 'https://github.com/UnlikeOtherAI/nessie-skills')
  assert.deepEqual(source.accepts, ['text/plain', 'application/vnd.github+json'])
  assert.ok(source.urls.every((url) => url.includes('UnlikeOtherAI/nessie-skills') && url.includes(commit)))
  await assert.rejects(previewPublicSkillImport({ commit: 'main' }, source.fetch))
  await assert.rejects(previewPublicSkillImport({ commit, repository: 'https://unknown.test/repo' }, source.fetch))
})

test('rejects symlinks, executable files and unsafe manifest paths before importing anything', async () => {
  for (const mode of ['120000', '100755']) {
    await assert.rejects(previewPublicSkillImport({ commit }, fetcher(manifest, mode).fetch), /nonexecutable/)
  }
  await assert.rejects(previewPublicSkillImport({ commit, manifestPath: '../catalog.json' }, fetcher().fetch), /relative path/)
})

test('tampered files and duplicate catalogue slugs are rejected without a database write', async () => {
  const db = { platformSkill: { async findUnique() { return null } } } as unknown as PrismaClient
  await assert.rejects(importPublicSkills(db, 'operator', { commit }, fetcher(manifest, '100644', 'Changed').fetch), /hash/)
  const repeated = { ...manifest, skills: [entry, entry] }
  await assert.rejects(previewPublicSkillImport({ commit }, fetcher(repeated).fetch), /repeats/)
})

test('retains an existing slug instead of replacing a curator’s edited bundle or publishing it', async () => {
  const db = { platformSkill: { async findUnique() { return { id: 'existing' } } } } as unknown as PrismaClient
  const result = await importPublicSkills(db, 'operator', { commit }, fetcher().fetch)
  assert.deepEqual(result, { imported: [], retained: ['research'] })
})
