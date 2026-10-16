import assert from 'node:assert/strict'
import test from 'node:test'

import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { RunContext } from '../execute/types.js'
import { runBrowserWriteTarget } from './browser-session-target.js'

test('browser write preflight carries the admitted identity into personal-session authority', async () => {
  const identity = { organizationId: 'external-org', subject: 'subject', teamId: 'other-team', tokenVersion: 1 }
  const actorContext = {
    actionContext: { uoaIdentity: identity },
  } as AuthorizedActionContext
  const consumedSources = createConsumedSourceSink()
  consumedSources.addPrivateConversationSource({ sourceAuthorUserId: 'person', sourceChannelId: 'private-room' })
  const context = {
    agent: { id: 'agent', visibility: 'private', ownerUserId: 'person' },
    channel: { id: 'channel', organizationId: 'organization' },
    consumedSources,
    run: { id: 'run', principalUserId: 'person', threadId: 'thread' },
  } as RunContext
  const prisma = {
    channel: { findFirst: async () => ({ project: { teamId: 'team' }, systemChannelType: null }) },
    thread: { findFirst: async () => ({ channel: {
      _count: { members: 1 }, project: { teamId: 'team' }, type: 'dm', visibility: 'private',
    } }) },
    agent: { findFirst: async () => ({ visibility: 'private', ownerUserId: 'person', systemManaged: false }) },
    team: { findFirst: async () => ({
      externalOrgId: 'external-org', externalTeamId: 'external-team',
      project: { organization: { externalOrgId: 'external-org' } },
    }) },
    organization: { findUnique: async () => { throw new Error('Preflight dropped the admitted identity') } },
  }

  assert.equal(await runBrowserWriteTarget(
    prisma as never, context, actorContext, BROWSER_OPEN_TOOL_ID, { session: 'personal' },
  ), null)
})
