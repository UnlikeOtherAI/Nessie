import assert from 'node:assert/strict'
import test from 'node:test'
import type { DisclosureViewer } from '@nessie/runtime'
import {
  canReadKnowledgePageVersion,
  readableKnowledgePageVersion,
  readableKnowledgePageVersions,
  type KnowledgePageVersionRecord,
  type KnowledgeProvider,
} from '../src/index.js'

/**
 * The version half of a document read, shared by the page's version list route,
 * the downloads and previews, the paired-agent document tools and the agent's
 * `kb_page_versions`: newest first, and only what this viewer may read.
 */

const organizationId = '00000000-0000-4000-8000-000000000001'
const pageId = '00000000-0000-4000-8000-000000000002'
const channelId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-000000000004'
const id = (number: number): string => `00000000-0000-4000-8000-0000000000${String(number).padStart(3, '0')}`

const version = (number: number, overrides: Partial<KnowledgePageVersionRecord> = {}): KnowledgePageVersionRecord => ({
  attachmentId: null,
  authorId: userId,
  authorType: 'user',
  basisScopes: [],
  body: `<p>Revision ${number}</p>`,
  bodyRef: null,
  changeComment: null,
  createdAt: `2026-12-0${number}T12:00:00.000Z`,
  disclosureSources: [],
  id: id(number),
  origin: 'user_authored',
  pageId,
  trust: 'observed',
  versionNumber: number,
  ...overrides,
})

// Newest first, as the provider lists them: version 3 was saved from a private
// room, version 2 carries a basis of its own.
const history = [
  version(3, { disclosureSources: [{ sourceAuthorUserId: userId, sourceChannelId: channelId }] }),
  version(2, { basisScopes: [{ scopeId: 'project-finance', scopeType: 'project' }] }),
  version(1),
]

const providerOf = (versions: readonly KnowledgePageVersionRecord[], asked: string[] = []): Pick<KnowledgeProvider, 'listVersions'> => ({
  listVersions: async (_organizationId: string, _pageId: string, versionId?: string) => {
    asked.push(versionId ?? 'all')
    return versionId === undefined ? [...versions] : versions.filter((entry) => entry.id === versionId)
  },
})

const viewer = (scopes: Array<{ scopeId: string; scopeType: string }>): DisclosureViewer => ({ kind: 'user', scopes, userId })

test('the version list is the provider order, keeping only what this viewer may read', async () => {
  const provider = providerOf(history)
  const inTheRoom = await readableKnowledgePageVersions(
    provider, organizationId, pageId, viewer([{ scopeId: channelId, scopeType: 'channel' }]))
  assert.deepEqual(inTheRoom.map((entry) => entry.versionNumber), [3, 1], 'version 2 keeps its own basis')

  const inBoth = await readableKnowledgePageVersions(provider, organizationId, pageId,
    viewer([{ scopeId: channelId, scopeType: 'channel' }, { scopeId: 'project-finance', scopeType: 'project' }]))
  assert.deepEqual(inBoth.map((entry) => entry.versionNumber), [3, 2, 1])
})

test('a viewer assembled without a disclosure viewer reads every version', async () => {
  const listed = await readableKnowledgePageVersions(providerOf(history), organizationId, pageId, null)
  assert.deepEqual(listed.map((entry) => entry.versionNumber), [3, 2, 1])
  assert.equal(canReadKnowledgePageVersion(history[1]!, null), true)
})

test('a version the viewer may not read is not listed, and names the page it was asked for', async () => {
  const asked: string[] = []
  const outside = await readableKnowledgePageVersions(providerOf(history, asked), organizationId, pageId, viewer([]))
  assert.deepEqual(outside.map((entry) => entry.versionNumber), [1])
  assert.deepEqual(asked, ['all'])
})

test('one exact version is found, checked against the same rule, or is null', async () => {
  const asked: string[] = []
  const provider = providerOf(history, asked)
  const reader = viewer([{ scopeId: 'project-finance', scopeType: 'project' }])
  assert.equal((await readableKnowledgePageVersion(provider, organizationId, pageId, id(2), reader))?.versionNumber, 2)
  assert.deepEqual(asked, [id(2)], 'the provider is asked for that version alone')
  assert.equal(await readableKnowledgePageVersion(provider, organizationId, pageId, id(3), reader), null,
    'a version saved from a room the reader is not in')
  assert.equal(await readableKnowledgePageVersion(provider, organizationId, pageId, id(9), reader), null,
    'a version this page does not have')
})
