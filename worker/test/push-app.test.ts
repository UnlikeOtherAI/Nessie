import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { pushAppInterface } from '../src/control/push-app.js'
import { deliverNativeTokens } from '../src/control/push-native-delivery.js'
import { deliverWebPush } from '../src/control/web-push-delivery.js'

/**
 * Push for a team goes only to the devices and browsers registered through
 * its app (docs/standards/team-hosts.md, "Two apps, one sign-in"): the app is
 * the team's interface, and without a family address every registration
 * receives every push, as before.
 */
const FAMILY_TEAM = 'family-team'
const withFamilyAddress = async (run: () => Promise<void>): Promise<void> => {
  const before = process.env.NESSIE_FAMILY_ORIGIN
  process.env.NESSIE_FAMILY_ORIGIN = 'https://family.nessie.test'
  try { await run() } finally {
    if (before === undefined) delete process.env.NESSIE_FAMILY_ORIGIN
    else process.env.NESSIE_FAMILY_ORIGIN = before
  }
}

const interfaces = (teams: string[]) => ({
  scopedSetting: { findMany: async ({ where }: { where: { teamId: { in: string[] } } }) =>
    where.teamId.in.filter((teamId) => teamId.startsWith('family')).map((teamId) => ({ teamId, value: 'family' })) },
  team: { findMany: async () => teams.map((id) => ({ id })) },
}) as unknown as Pick<PrismaClient, 'scopedSetting' | 'team'>

test('a push belongs to its team’s app, and an organisation’s own push to its teams’ app', async () => {
  await withFamilyAddress(async () => {
    assert.equal(await pushAppInterface(interfaces([]), { organizationId: 'o', teamId: FAMILY_TEAM }), 'family')
    assert.equal(await pushAppInterface(interfaces([]), { organizationId: 'o', teamId: 'work-team' }), 'work')
    assert.equal(await pushAppInterface(interfaces(['family-1']), { organizationId: 'o' }), 'family')
    assert.equal(await pushAppInterface(interfaces(['family-1', 'work-1']), { organizationId: 'o' }), 'work')
    assert.equal(await pushAppInterface(interfaces([]), { organizationId: 'o' }), 'work')
  })
})

test('without a family address a push goes to every registration', async () => {
  const before = process.env.NESSIE_FAMILY_ORIGIN
  delete process.env.NESSIE_FAMILY_ORIGIN
  try {
    assert.equal(await pushAppInterface(interfaces([]), { organizationId: 'o', teamId: FAMILY_TEAM }), null)
  } finally { if (before !== undefined) process.env.NESSIE_FAMILY_ORIGIN = before }
})

test('the send asks only for the push’s own app’s devices and browsers', async () => {
  for (const appInterface of ['family', 'work', null] as const) {
    const asked: Record<string, unknown>[] = []
    const prisma = {
      deviceToken: { findMany: async ({ where }: { where: Record<string, unknown> }) => { asked.push(where); return [] } },
      webPushSubscription: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => { asked.push(where); return [] },
      },
    } as never
    const common = { prisma, recipientIds: ['u'], organizationId: 'o', appInterface, messageId: null,
      notificationKey: 'push:test', payload: { title: 't', body: 'b' } as never }
    await deliverNativeTokens({ ...common, prepareRecipient: async (_e, payload) => payload, apnsCreds: null,
      fcmCreds: null, senders: {} as never, retryDelayMs: () => 0, surface: { kind: 'none' } as never,
      now: () => new Date(), bypassSurfaceSuppression: true })
    await deliverWebPush({ ...common, prepareRecipient: async (_e, payload) => payload,
      creds: { publicKey: 'p', privateKey: 'k', subject: 'mailto:ops@example.com' }, deepLinkUrl: '/channels' } as never)
    assert.equal(asked.length, 2)
    for (const where of asked) {
      if (appInterface) assert.equal(where.appInterface, appInterface)
      else assert.equal('appInterface' in where, false, 'one app: every registration')
    }
  }
})
