import assert from 'node:assert/strict'
import test from 'node:test'
import type { RememberSourceContent } from '../src/remember-sources.js'
import { sourceFitsRememberAudience } from '../src/remember-sources.js'

test('shared source authorization excludes private inherited lineage even on a public source', () => {
  const content: RememberSourceContent = {
    source: { kind: 'artifact', id: 'source', revision: 'v1', rootId: 'source', epoch: 0 },
    content: 'derived answer', basis: [], channelId: 'public-room', teamId: 'team', publicChannel: true,
    humanAuthorId: null, disclosureSources: [{ sourceChannelId: 'private-room', sourceAuthorUserId: 'alice' }],
  }
  const audience = { cohort: { scope: 'shared' as const, organizationId: 'external-org',
    agentId: 'agent', subject: null, teamId: 'external-team' },
  localTeamId: 'team', localOrganizationId: 'org', personalDestination: false }
  assert.equal(sourceFitsRememberAudience(content, audience), false)
  assert.equal(sourceFitsRememberAudience({ ...content, disclosureSources: [] }, audience), true)
})

test('personal evidence stays inside its selected team despite the same private owner', () => {
  const content: RememberSourceContent = {
    source: { kind: 'message', id: 'source', revision: 'v1', rootId: 'source', epoch: 0 },
    content: 'own private correction', basis: [{ scopeType: 'user', scopeId: 'alice' }],
    channelId: 'private-room', teamId: 'team-a', publicChannel: false,
    humanAuthorId: 'alice', disclosureSources: [{ sourceChannelId: 'private-room', sourceAuthorUserId: 'alice' }],
  }
  const audience = { cohort: null, localTeamId: 'team-a', localOrganizationId: 'org', personalDestination: true }
  assert.equal(sourceFitsRememberAudience(content, audience), true)
  assert.equal(sourceFitsRememberAudience({ ...content, teamId: 'team-b' }, audience), false)
  assert.equal(sourceFitsRememberAudience(content, { ...audience, localTeamId: 'team-b' }), false)
})
