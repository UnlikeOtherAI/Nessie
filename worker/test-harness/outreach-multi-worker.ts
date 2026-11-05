import { once } from 'node:events'
import { PrismaClient } from '@prisma/client'
import type { PreparedSavedActorAuthority } from '@nessie/runtime'
import type { OutreachSendJob } from '@nessie/schemas'

import { sendOutreachBatch } from '../src/control/outreach/send-batch.js'

/** A separate sender process; only UOA admission and the external provider are fixtures. */
const input = JSON.parse(process.argv[2]!) as { job: OutreachSendJob; conversationId: string; hold: boolean }
const prisma = new PrismaClient()
let held = false
try {
  await sendOutreachBatch({ prisma, readConsent: async () => new Map(),
    prepareAuthority: async () => ({ decision: { entitlements: { kind: 'local' }, status: 'allowed' },
      consume: async () => ({ status: 'allowed' }) }) as unknown as PreparedSavedActorAuthority,
    send: async (message) => {
      process.send!({ offered: message.to })
      if (input.hold && !held) {
        held = true
        await once(process, 'message', { signal: AbortSignal.timeout(30_000) })
      }
      await prisma.commsMessage.create({ data: { conversationId: input.conversationId, body: message.body,
        clientRequestId: message.sendKey, deliveryState: 'sent', kind: 'outbound', occurredAt: new Date() } })
      return { kind: 'sent' }
    },
  }, input.job, { signal: AbortSignal.timeout(60_000) })
} finally {
  await prisma.$disconnect()
  process.disconnect!()
}
