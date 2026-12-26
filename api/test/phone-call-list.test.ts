import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { listPhoneCalls } from '../src/services/voice/telephony/phone-call-reads.js'

/*
 * The Calls panel of one number (docs/standards/voice-calling.md): the number
 * narrows the query itself, so the newest 50 are that number's newest 50.
 */

const BUSY = '10000000-0000-4000-8000-000000000001'
const QUIET = '10000000-0000-4000-8000-000000000002'

type Where = { AND?: Array<{ allocation?: { numberId?: string } }> }

const calls = [
  ...Array.from({ length: 60 }, (_, index) => ({ id: `busy-${index}`, numberId: BUSY, at: 1000 + index })),
  { id: 'quiet-1', numberId: QUIET, at: 1 },
]

/** The store as far as this read goes: the number filter, newest first, then the page. */
const prisma = {
  phoneCall: { findMany: async ({ take, where }: { take: number; where: Where }) => {
    const numberId = where.AND?.find((clause) => clause.allocation)?.allocation?.numberId
    return calls.filter((call) => !numberId || call.numberId === numberId)
      .sort((left, right) => right.at - left.at).slice(0, take)
      .map(({ id }) => ({ id, direction: 'inbound', callerSubject: 'person', initiatedBySubject: null,
        consumedCredits: null, transfer: null }))
  } },
  smsOperation: { findMany: async () => [] },
} as unknown as PrismaClient

const actor = { tenant: { organizationId: 'organisation', teamId: 'team' },
  actionContext: { uoaIdentity: { subject: 'person' } } } as unknown as AuthorizedActionContext

test('a busy number does not push another number’s calls out of its list', async () => {
  const quiet = await listPhoneCalls(prisma, actor, true, QUIET)
  assert.deepEqual(quiet.calls.map((call) => call.id), ['quiet-1'])
  const team = await listPhoneCalls(prisma, actor, true)
  assert.equal(team.calls.length, 50)
})
