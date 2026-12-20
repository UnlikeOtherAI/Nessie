import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initializeLocalization } from '../src/i18n/i18n.js'
import type { ResolveActor } from '../src/components/shared/ActorName'
import { formatVersionAuthor, VersionHistory } from '../src/components/features/knowledge/VersionHistory'
import type { KnowledgePageRecord, KnowledgeVersionRecord } from '../src/facades/knowledge/hooks'

await initializeLocalization()

const makeVersion = (overrides: Partial<KnowledgeVersionRecord> = {}): KnowledgeVersionRecord => ({
  id: 'ver-1',
  pageId: 'page-1',
  versionNumber: 1,
  body: 'Hello world',
  bodyRef: null,
  attachmentId: null,
  sourceContentHash: null,
  authorType: 'user',
  authorId: '11111111-1111-4111-8111-111111111111',
  changeComment: null,
  createdAt: '2026-12-20T12:51:40Z',
  sourceRef: 'knowledge:page-1:ver-1',
  visibilityReason: 'ok',
  policyChainTrace: [],
  ...overrides,
})

const makePage = (version: KnowledgeVersionRecord): KnowledgePageRecord => ({
  id: 'page-1',
  spaceId: 'space-1',
  parentPageId: null,
  kind: 'document',
  title: 'Runbook',
  status: 'published',
  summary: null,
  labels: [],
  metadata: null,
  position: 0,
  publishedVersionId: version.id,
  latestVersion: version,
  publishedVersion: version,
  createdAt: version.createdAt,
  updatedAt: version.createdAt,
  sourceRef: 'knowledge:page-1',
  visibilityReason: 'ok',
  policyChainTrace: [],
})

test('formatVersionAuthor returns resolved display name for human and agent authors, and falls back when unnamed', () => {
  const resolveActor: ResolveActor = (kind, id) => {
    if (kind === 'user' && id === 'user-1') return { id, kind, name: 'Ondra Rafaj', named: true }
    if (kind === 'agent' && id === 'agent-1') return { id, kind, name: 'Sales Assistant', named: true }
    return { id, kind, name: id.slice(0, 8), named: false }
  }
  const fallback = (type: KnowledgeVersionRecord['authorType']) =>
    type === 'user' ? 'person' : type

  assert.equal(formatVersionAuthor({ authorId: 'user-1', authorType: 'user' }, resolveActor, fallback), 'Ondra Rafaj')
  assert.equal(formatVersionAuthor({ authorId: 'agent-1', authorType: 'agent' }, resolveActor, fallback), 'Sales Assistant')
  assert.equal(formatVersionAuthor({ authorId: 'missing-id', authorType: 'user' }, resolveActor, fallback), 'person')
})

test('VersionHistory renders the resolved author display name instead of literal "by user"', () => {
  const version = makeVersion({ authorId: 'user-1', authorType: 'user' })
  const page = makePage(version)

  const resolvedHtml = renderToStaticMarkup(h(VersionHistory, {
    authorLabel: () => 'Ondra Rafaj',
    canRestore: false,
    onDownload: () => {},
    onRestore: () => {},
    page,
    versions: [version],
  }))
  assert.match(resolvedHtml, /by Ondra Rafaj/)
  assert.doesNotMatch(resolvedHtml, /by user/)

  const defaultHtml = renderToStaticMarkup(h(VersionHistory, {
    canRestore: false,
    onDownload: () => {},
    onRestore: () => {},
    page,
    versions: [version],
  }))
  assert.doesNotMatch(defaultHtml, /by user/)
  assert.match(defaultHtml, /by person/)
})
