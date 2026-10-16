import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import type { LiveEntitlementDecision, ResolveLiveEntitlementsInput } from '@nessie/runtime'
import type { PushBadgePrisma } from '../src/control/push-badge.js'
import { loadPushBadgeCount } from '../src/control/push-badge.js'

const allowedUoa: LiveEntitlementDecision = {
  status: 'allowed',
  entitlements: {
    kind: 'uoa',
    organizationId: 'local-org',
    organizationRole: 'member',
    // Runtime entitlement decisions expose mapped local team IDs. The
    // alert-authority contract carries external IDs separately.
    teamIds: ['local-team-a'],
    teamRoles: { 'external-team-a': 'member' },
    userId: 'user-a',
  },
}

const makePrisma = () => {
  let channelWhere: unknown
  let teamWhere: unknown
  let alertWhere: unknown
  let messageSql: Prisma.Sql | undefined
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'external-org' }) },
    team: {
      findMany: async ({ where }: { where: unknown }) => {
        teamWhere = where
        return [{ id: 'local-team-a', externalOrgId: 'external-org', externalTeamId: 'external-team-a' }]
      },
    },
    project: {
      findMany: async ({ where }: { where: unknown }) => {
        assert.match(JSON.stringify(where), /local-team-a/)
        return [{ id: 'project-a' }]
      },
    },
    thread: {
      findMany: async ({ where }: { where: unknown }) => {
        assert.match(JSON.stringify(where), /local-team-a/)
        return [{ id: 'thread-a' }]
      },
    },
    taskSet: { findMany: async () => [{ id: 'task-set-a' }] },
    channel: {
      findMany: async ({ where }: { where: unknown }) => {
        channelWhere = where
        return [{ id: 'channel-a' }]
      },
    },
    $queryRaw: async (sql: Prisma.Sql) => {
      messageSql = sql
      return [{ unread_count: 3n }]
    },
    userAlert: {
      count: async ({ where }: { where: unknown }) => {
        alertWhere = where
        return 2
      },
    },
  } as unknown as PushBadgePrisma
  return {
    prisma,
    get channelWhere() { return channelWhere },
    get teamWhere() { return teamWhere },
    get alertWhere() { return alertWhere },
    get messageSql() { return messageSql },
  }
}

const readUoa = async (
  _prisma: PushBadgePrisma,
  _input: ResolveLiveEntitlementsInput,
): Promise<LiveEntitlementDecision> => allowedUoa

test('the background badge uses the live UOA team set for messages and alerts', async () => {
  const state = makePrisma()
  const badge = await loadPushBadgeCount(state.prisma, {
    organizationId: 'local-org', userId: 'user-a',
  }, readUoa)

  assert.equal(badge, 5)
  assert.match(JSON.stringify(state.teamWhere), /local-team-a/)
  assert.doesNotMatch(JSON.stringify(state.teamWhere), /external-team-a/)
  assert.match(JSON.stringify(state.channelWhere), /local-team-a/)
  assert.doesNotMatch(JSON.stringify(state.channelWhere), /local-team-b/)
  assert.ok(state.messageSql?.values.includes('channel-a'))
  assert.ok(state.alertWhere)
  assert.match(JSON.stringify(state.alertWhere), /external-team-a/)
  assert.match(JSON.stringify(state.alertWhere), /task-set-a/)
  assert.doesNotMatch(JSON.stringify(state.alertWhere), /external-team-b|local-team-b/)
})

test('a denied background identity produces an empty badge without a local fallback', async () => {
  const state = makePrisma()
  const denied = async (): Promise<LiveEntitlementDecision> => ({ status: 'denied' })
  assert.equal(await loadPushBadgeCount(state.prisma, {
    organizationId: 'local-org', userId: 'user-a',
  }, denied), 0)
  assert.equal(state.messageSql, undefined)
  assert.equal(state.alertWhere, undefined)
})

test('a UOA outage propagates so the notification job retries', async () => {
  const state = makePrisma()
  const unavailable = async (): Promise<LiveEntitlementDecision> => ({ status: 'unavailable' })
  await assert.rejects(loadPushBadgeCount(state.prisma, {
    organizationId: 'local-org', userId: 'user-a',
  }, unavailable), { name: 'UoaEntitlementAuthorizationError' })
  assert.equal(state.messageSql, undefined)
  assert.equal(state.alertWhere, undefined)
})
