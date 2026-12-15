import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission, HumanAuthorityReceipt, HumanAuthorityScope } from '@nessie/runtime'

import { resolveTriggerExecutionOrigin } from './trigger-origin.js'
import { assertTriggerRunAdmission } from './trigger-run-admission.js'

/**
 * A fire has no session, so the creator's UOA identity has to travel with the
 * trigger. These pin the carrying: it must survive from `launchOrigin` onto the
 * execution origin, and its absence must stay absent rather than being invented
 * from anything mutable.
 */

const ORG = '00000000-0000-4000-8000-0000000000a1'
const TEAM = '00000000-0000-4000-8000-0000000000b1'
const USER = '00000000-0000-4000-8000-0000000000c1'

const identity = {
  organizationId: 'uoa-org',
  subject: 'uoa-sub',
  teamId: 'uoa-team',
  tokenVersion: 17,
}

const agent = { organizationId: ORG, projectId: null, teamId: TEAM }

test('a captured UOA identity reaches the execution origin', () => {
  const origin = resolveTriggerExecutionOrigin({
    agent,
    channelOrganizationId: ORG,
    config: {
      createdByUserId: USER,
      launchOrigin: { organizationId: ORG, teamId: TEAM, uoaIdentity: identity, userId: USER },
    },
    triggerType: 'interval',
  })
  assert.deepEqual(origin.uoaIdentity, identity)
  assert.equal(origin.userId, USER)
})

test('a schedule created before capture carries none — and none is invented', () => {
  const origin = resolveTriggerExecutionOrigin({
    agent,
    channelOrganizationId: ORG,
    config: {
      createdByUserId: USER,
      launchOrigin: { organizationId: ORG, teamId: TEAM, userId: USER },
    },
    triggerType: 'interval',
  })
  assert.equal(origin.uoaIdentity, undefined)
})

test('a malformed identity fails the whole origin closed, never partially trusted', () => {
  // The identity is part of the launch origin, so a half-formed tuple
  // invalidates the origin rather than quietly degrading to "no identity" —
  // which would let a schedule run under weaker provenance than it was
  // created with.
  assert.throws(
    () =>
      resolveTriggerExecutionOrigin({
        agent,
        channelOrganizationId: ORG,
        config: {
          createdByUserId: USER,
          launchOrigin: {
            organizationId: ORG,
            teamId: TEAM,
            uoaIdentity: { subject: 'uoa-sub' },
            userId: USER,
          },
        },
        triggerType: 'interval',
      }),
    /missing or malformed/,
  )
})

// Every trigger records who set it up as `authorUserId`. That is authorship
// only (docs/standards/ticket-work.md): the one identity a fire acts as is a
// schedule's `createdByUserId` with its `launchOrigin`, so an author on any
// other trigger reconstructs nobody.
test('a trigger\'s author grants its fires nothing', () => {
  for (const triggerType of ['manual', 'webhook', 'event', 'ticket_changed'] as const) {
    const origin = resolveTriggerExecutionOrigin({
      agent,
      channelOrganizationId: ORG,
      config: { authorUserId: USER },
      triggerType,
    })
    assert.equal(origin.userId, null, triggerType)
  }
})

// A Personal Assistant trigger is its author's own and carries their launch
// identity on every type (`createAgentTrigger`), so a webhook or an event
// fires as its author exactly as a schedule does: the assistant acts for its
// person whatever woke it.
test('a Personal Assistant trigger of any type fires as its author', () => {
  for (const triggerType of ['manual', 'webhook', 'event'] as const) {
    const origin = resolveTriggerExecutionOrigin({
      agent: { organizationId: ORG, projectId: null, teamId: null },
      channelOrganizationId: ORG,
      config: {
        authorUserId: USER,
        createdByUserId: USER,
        launchOrigin: { organizationId: ORG, teamId: TEAM, userId: USER },
      },
      triggerType,
    })
    assert.equal(origin.userId, USER, triggerType)
    assert.equal(origin.teamId, TEAM, triggerType)
  }
})

// An internal event's trigger records whose standing its recheck asks as
// `installedByUserId` (docs/standards/internal-events.md). That is a person to
// re-check, never a person to act as: its wake runs as the agent, so neither
// key reconstructs anybody.
test('an internal event trigger\'s installer grants its fires nothing', () => {
  const origin = resolveTriggerExecutionOrigin({
    agent,
    channelOrganizationId: ORG,
    config: { authorUserId: USER, event: 'finance.research_requested', installedByUserId: USER },
    triggerType: 'event',
  })
  assert.equal(origin.userId, null)
  assert.equal(origin.uoaIdentity, undefined)
})

// Private or team-wide (docs/standards/trigger-visibility.md). A private
// trigger carries its owner on every type, so its fire acts as them whatever
// woke it; a team-wide one carries nobody, and the person who armed it is its
// payer only.
test('a private trigger of any type fires as its owner', () => {
  for (const triggerType of ['manual', 'webhook', 'event', 'scheduled', 'interval'] as const) {
    const origin = resolveTriggerExecutionOrigin({
      agent,
      channelOrganizationId: ORG,
      config: {
        authorUserId: USER,
        createdByUserId: USER,
        launchOrigin: { organizationId: ORG, teamId: TEAM, userId: USER },
      },
      triggerType,
    })
    assert.equal(origin.userId, USER, triggerType)
    assert.equal(origin.authorizer, undefined, triggerType)
  }
})

test('a team-wide schedule fires as the agent, with its payer beside it and nobody to act as', () => {
  const payer = { organizationId: ORG, teamId: TEAM, userId: USER }
  for (const triggerType of ['scheduled', 'interval'] as const) {
    const origin = resolveTriggerExecutionOrigin({
      agent,
      channelOrganizationId: ORG,
      config: { authorUserId: USER, authorizerOrigin: payer, cron: '0 9 * * *' },
      triggerType,
    })
    assert.equal(origin.userId, null, triggerType)
    assert.equal(origin.uoaIdentity, undefined, triggerType)
    assert.deepEqual(origin.authorizer, payer, triggerType)
    assert.equal(origin.teamId, TEAM, triggerType)
  }
})

test('a schedule that carries nobody and names no payer still does not run', () => {
  assert.throws(() => resolveTriggerExecutionOrigin({
    agent, channelOrganizationId: ORG, config: { authorUserId: USER, cron: '0 9 * * *' }, triggerType: 'scheduled',
  }), /no authenticated launch origin/)
  // A malformed payer is no payer.
  assert.throws(() => resolveTriggerExecutionOrigin({
    agent, channelOrganizationId: ORG, config: { authorizerOrigin: { userId: USER } }, triggerType: 'interval',
  }), /no authenticated launch origin/)
})

test('a team-wide schedule whose payer armed it in another team does not run there', () => {
  const elsewhere = '00000000-0000-4000-8000-0000000000b2'
  assert.throws(() => resolveTriggerExecutionOrigin({
    agent,
    channelOrganizationId: ORG,
    config: { authorizerOrigin: { organizationId: ORG, teamId: elsewhere, userId: USER } },
    triggerType: 'scheduled',
  }), /no longer matches its agent/)
})

test('hosted team-wide automation uses the payer for admission and runs as the agent', async () => {
  const payer = { organizationId: ORG, teamId: TEAM, userId: USER, uoaIdentity: identity }
  const prisma = {
    thread: { findUnique: async () => ({ channelId: 'channel', channel: {
      deletedAt: null, dashboardId: null, organizationId: ORG,
    } }) },
    agentBinding: { findFirst: async () => ({ id: 'binding' }) },
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    team: { findFirst: async () => ({ id: TEAM }) },
  } as unknown as PrismaClient
  const admit: HumanAuthorityAdmission = Object.assign(async (scope: HumanAuthorityScope) => {
    assert.deepEqual(scope, payer)
    return { status: 'allowed' as const, recheckBy: null, entitlements: {
      kind: 'uoa' as const, organizationId: ORG, organizationRole: 'admin',
      teamIds: [TEAM], teamRoles: { [TEAM]: 'member' }, userId: USER,
    } }
  }, { prepare: async () => assert.fail('Unexpected prepared admission'),
    consume: async () => assert.fail('Unexpected receipt consumption') })

  for (const triggerType of ['scheduled', 'interval', 'webhook', 'event'] as const) {
    const input = { agent: { ...agent, agentKind: 'shared' as const }, agentId: 'agent',
      config: { authorizerOrigin: payer }, targetChannelId: 'channel', targetThreadId: 'thread', triggerType }
    const { executionOrigin } = await assertTriggerRunAdmission(prisma, input, admit)
    assert.equal(executionOrigin.userId, null, triggerType)
    assert.equal(executionOrigin.uoaIdentity, undefined, triggerType)
    assert.deepEqual(executionOrigin.authorizer, payer)
    const deny = Object.assign(async () => ({ status: 'denied' as const, interactionRequired: true }),
      { prepare: admit.prepare, consume: admit.consume })
    await assert.rejects(() => assertTriggerRunAdmission(prisma, input, deny), /can no longer authorize it/)
  }

  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const prepared: HumanAuthorityAdmission = Object.assign(async () => assert.fail('Unexpected unprepared admission'), {
    prepare: async (scope: HumanAuthorityScope, options?: { fresh?: boolean }) => {
      assert.equal(options?.fresh, true)
      return { decision: await admit(scope), receipt }
    },
    consume: async (tx: unknown, scope: HumanAuthorityScope, held: HumanAuthorityReceipt) => {
      assert.equal(tx, prisma)
      assert.deepEqual(scope, payer)
      assert.equal(held, receipt)
      return { status: 'denied' as const, interactionRequired: true }
    },
  })
  const commit = await assertTriggerRunAdmission(prisma, { agent: { ...agent, agentKind: 'shared' }, agentId: 'agent',
    config: { authorizerOrigin: payer }, targetChannelId: 'channel', targetThreadId: 'thread', triggerType: 'scheduled',
  }, prepared, { prepareForCommit: true })
  assert.equal(commit.executionOrigin.userId, null)
  assert.ok(commit.consumeHostedAuthority)
  assert.equal(await commit.consumeHostedAuthority(prisma), false, 'revoked custody must stop commit')
})
