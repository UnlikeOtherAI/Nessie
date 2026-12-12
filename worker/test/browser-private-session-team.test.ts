import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'

import { cloudBrowserTool } from '../src/run/browser-cloud/browser-tools.js'

/** Private browser custody is platform-wide; the assistant home still resolves
 * its actual selected team for content and billing attribution. */

const AUTH_SECRET = 'test-auth-secret-for-private-session-team'
// `browser_open` seals the connect URL with the ring `loadConfig()` reads.
process.env.NESSIE_AUTH_SECRET = AUTH_SECRET
process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'test-rotation'
process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ 'test-rotation': AUTH_SECRET })
process.env.NESSIE_ENCRYPTION_LEGACY_KEY = AUTH_SECRET

const ORG = '11111111-1111-4111-8111-111111111111'
const HOME = '22222222-2222-4222-8222-222222222222'
const SYSTEM_TEAM = '33333333-3333-4333-8333-333333333333'
const SELECTED_TEAM = '44444444-4444-4444-8444-444444444444'
const PERSON = '55555555-5555-4555-8555-555555555555'
const CONNECTION = '66666666-6666-4666-8666-666666666666'

/** Admission is past what this test is about; reaching it means an account was found. */
const ADMITTED = 'admission reached'

const harness = () => {
  const lookups: unknown[] = []
  let teamReads = 0
  const prisma = {
    channelMember: { findMany: async () => [{ userId: PERSON }] },
    // The Personal Assistant's home sits under its team's channel root.
    channel: { findFirst: async () => { teamReads++; return { project: { teamId: SELECTED_TEAM } } } },
    cloudBrowserConnection: {
      findFirst: async ({ where }: { where: unknown }) => {
        lookups.push(where)
        return { id: CONNECTION, scope: 'platform', projectId: 'provider-project', apiKeyRef: 'ref' }
      },
    },
    scopedSetting: { findMany: async () => [] },
    // The run holds no browser yet, so its result has no secure entry to scrub.
    cloudBrowserSession: { findMany: async () => [] },
    $transaction: async () => { throw new Error(ADMITTED) },
  } as unknown as PrismaClient
  const context = {
    actorContext: { tenant: { organizationId: ORG, teamId: SELECTED_TEAM }, actionContext: {
      billingOrigin: { userId: PERSON, uoaIdentity: { subject: 'browser-test-payer' } },
    } },
    agentId: '77777777-7777-4777-8777-777777777777',
    agentIdentity: { visibility: 'team', ownerUserId: null },
    channel: { id: HOME, organizationId: ORG, teamId: SYSTEM_TEAM, systemChannelType: 'personal_assistant' },
    // This test stops at the admission transaction, before any billing call.
    cloudBrowser: { prisma, billing: {}, resolveSecret: async () => 'key' },
    consumedSources: { add: () => undefined },
    prisma,
    run: { id: '88888888-8888-4888-8888-888888888888', threadId: '99999999-9999-4999-8999-999999999999', interactive: true },
  }
  return { context, lookups, teamReads: () => teamReads }
}

test('a private assistant-home session resolves its selected team and uses the platform connection', async () => {
  const { context, lookups, teamReads } = harness()
  const result = await cloudBrowserTool(
    BROWSER_OPEN_TOOL_ID,
    { session: 'private', url: 'https://example.com/' },
    context as never,
  )
  assert.deepEqual(lookups, [{ organizationId: null, scope: 'platform', status: 'active' }])
  assert.equal(teamReads(), 1)
  assert.equal(result?.success, false)
  assert.match(result?.output ?? '', new RegExp(ADMITTED))
})
