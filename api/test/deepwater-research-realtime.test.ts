import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { WsEventSchema, WsScopeSchema, type WsScope } from '@nessie/schemas'

import { DeepWaterAnnouncements, publishDeepWaterAnnouncements,
  type DeepWaterRealtime, type DeepWaterRunAnnouncement } from '../../worker/src/control/deepwater-announce.js'
import { shouldDeliverWsNotification } from '../src/realtime/notification-scopes.js'
import { publishDeepWaterRunUpdated } from '../src/routes/integrations/research-run-support.js'
import type { RealtimeHub } from '../src/routes/types.js'

for (const publisher of ['api', 'worker'] as const) {
  test(`${publisher} research notices require the requester and live membership of the owning selected team`, async () => {
    const run: DeepWaterRunAnnouncement = {
      id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), requestedByUserId: randomUUID(),
      channelId: randomUUID(), cardMessageId: null, originKind: 'person',
    }
    const sent: Array<{ scopes: WsScope[]; event: string; data: unknown }> = []
    const realtime: DeepWaterRealtime = {
      publishWs: async (scopes, input) => {
        sent.push({ scopes, event: input.event, data: input.data })
        return WsEventSchema.parse({ ...input, type: 'event', ts: new Date().toISOString() })
      },
    }
    const publish = async () => {
      if (publisher === 'api') await publishDeepWaterRunUpdated(realtime as RealtimeHub, run)
      else {
        const announce = new DeepWaterAnnouncements()
        announce.run(run)
        await publishDeepWaterAnnouncements({ prisma: {} as PrismaClient, realtime }, announce)
      }
    }
    await publish()
    assert.equal(sent.length, 1, 'unlaunched drafts have no room notice')
    const notice = sent[0]!
    assert.equal(notice.event, 'integration.run.updated')
    assert.deepEqual(notice.data, { productSlug: 'deep-water', runId: run.id })
    assert.deepEqual(notice.scopes, [{ kind: 'user', organizationId: run.organizationId,
      userId: run.requestedByUserId, teamId: run.teamId }])

    const delivered = (teamId: string | null, active: boolean, userId = run.requestedByUserId) =>
      shouldDeliverWsNotification({
        notificationScopes: notice.scopes,
        connectionScopes: [WsScopeSchema.parse({ kind: 'user', organizationId: run.organizationId, userId }),
          ...(teamId ? [WsScopeSchema.parse({ kind: 'team', organizationId: run.organizationId, teamId })] : [])],
        canAccessTeam: async (organizationId, owningTeamId) => {
          assert.equal(organizationId, run.organizationId)
          assert.equal(owningTeamId, run.teamId)
          return active
        },
        canAccessOrganization: async () => true,
        canAccessChannel: async () => true,
        canAccessAgent: async () => true,
      })
    assert.equal(await delivered(run.teamId, true), true)
    assert.equal(await delivered(randomUUID(), true), false, 'same requester, sibling selected team')
    assert.equal(await delivered(null, true), false, 'no selected team')
    assert.equal(await delivered(run.teamId, false), false, 'team membership revoked')
    assert.equal(await delivered(run.teamId, true, randomUUID()), false, 'different team member')

    run.cardMessageId = randomUUID()
    sent.length = 0
    await publish()
    assert.equal(sent.length, 2, 'a posted card also refreshes the origin room')
    assert.deepEqual(sent[1]!.scopes, [{ kind: 'channel', channelId: run.channelId }])
  })
}
