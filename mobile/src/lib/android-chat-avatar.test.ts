import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_PALETTE,
  contrastingInk,
  decodeSvgDataUri,
  fallbackAgentBackgroundColor,
  getAgentGlyph,
  hidesAgentPortrait,
  resolveAgentAvatarPaths,
  resolvePersonAvatarPaths,
  resolveProjectAvatarPaths,
  safeRasterDataUri,
  safeRemoteAvatarUrl,
} from '../../modules/nessie-chat/android-ui/chat-avatar-model'

test('fallbackAgentBackgroundColor is deterministic within AGENT_PALETTE', () => {
  const first = fallbackAgentBackgroundColor('agent-123')
  assert.equal(fallbackAgentBackgroundColor('agent-123'), first)
  assert.ok((AGENT_PALETTE as readonly string[]).includes(first))
})

test('getAgentGlyph prefers emoji, then researcher/writer/default glyphs', () => {
  assert.equal(getAgentGlyph({ role: 'researcher', avatarEmoji: '🦊' }), '🦊')
  assert.equal(getAgentGlyph({ role: 'Sales Researcher' }), '🔍')
  assert.equal(getAgentGlyph({ role: 'Technical Writer' }), '📝')
  assert.equal(getAgentGlyph({ role: 'Sales Director' }), '⚡')
})

test('resolvePersonAvatarPaths relays user avatar, uoaSub fallback, and attachment', () => {
  assert.deepEqual(
    resolvePersonAvatarPaths({
      id: 'user-1',
      uoaSub: 'sub-99',
      avatarAttachmentId: 'att-7',
      avatarUrl: 'https://cdn.example.com/u.png',
    }),
    {
      paths: ['/api/v1/identity/users/user-1/avatar', '/api/attachments/att-7'],
      remote: 'https://cdn.example.com/u.png',
    },
  )

  assert.deepEqual(
    resolvePersonAvatarPaths({
      uoaSub: 'user_abc',
      avatarUrl: 'http://insecure.example.com/a.png',
    }),
    {
      paths: ['/api/v1/identity/team/members/user_abc/avatar'],
      remote: undefined,
    },
  )
})

test('resolveAgentAvatarPaths hides portraits of another viewer personal assistant', () => {
  const agent = {
    id: 'pa-1',
    role: 'assistant',
    avatarAttachmentId: 'att-pa',
    avatarUrl: 'https://cdn.example.com/pa.png',
    personalAssistantPrincipalId: 'owner-1',
    avatarBackgroundColor: '#D5E8FA',
  }

  const ownerResolved = resolveAgentAvatarPaths(agent, 'owner-1')
  assert.deepEqual(ownerResolved.paths, ['/api/attachments/att-pa'])
  assert.equal(ownerResolved.remote, 'https://cdn.example.com/pa.png')
  assert.equal(ownerResolved.background, '#D5E8FA')

  const otherResolved = resolveAgentAvatarPaths(agent, 'viewer-2')
  assert.deepEqual(otherResolved.paths, [])
  assert.equal(otherResolved.remote, undefined)
  assert.equal(otherResolved.background, '#D5E8FA')
  assert.equal(hidesAgentPortrait(agent, 'viewer-2'), true)
})

test('resolveProjectAvatarPaths and contrastingInk', () => {
  assert.deepEqual(
    resolveProjectAvatarPaths({ avatarAttachmentId: 'proj-att', avatarEmoji: '🍕' }),
    { paths: ['/api/attachments/proj-att'], glyph: '🍕' },
  )
  assert.equal(contrastingInk('#F8D7DA', '#FFFFFF'), '#18181B')
  assert.equal(contrastingInk('#1F2937', '#000000'), '#FFFFFF')
})

test('decodeSvgDataUri, safeRasterDataUri, and safeRemoteAvatarUrl enforce safe formats', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>'
  const svgUri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
  assert.equal(decodeSvgDataUri(svgUri), svg)
  assert.equal(decodeSvgDataUri('data:image/png;base64,AAAA'), undefined)
  assert.equal(safeRasterDataUri('data:image/webp;base64,AAAA'), 'data:image/webp;base64,AAAA')
  assert.equal(safeRemoteAvatarUrl('https://user:pass@example.com/a.png'), undefined)
  assert.equal(safeRemoteAvatarUrl('https://example.com/' + 'a'.repeat(2050)), undefined)
  assert.equal(safeRemoteAvatarUrl('https://cdn.example.com/avatar.png'), 'https://cdn.example.com/avatar.png')
})
