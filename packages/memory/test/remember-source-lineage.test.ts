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
