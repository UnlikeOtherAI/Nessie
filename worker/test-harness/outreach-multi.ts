import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OUTREACH_SEND_TOPIC, type AuthorizedActionContext, type OutreachSendJob } from '@nessie/schemas'
import { admitOutreachBatch, beginOutreachAudience, commitOutreachAudienceStep, createOutreachBatch,
  nextOutreachAudienceStep, outreachAudienceProgress, prepareOutreachRenderings,
  type OutreachAuthorityCapture } from '@nessie/team-admin'

const sender = (job: OutreachSendJob, conversationId: string, hold: boolean) => {
  const child = spawn(process.execPath,
    ['--import', 'tsx', fileURLToPath(new URL('./outreach-multi-worker.ts', import.meta.url)),
      JSON.stringify({ conversationId, hold, job })], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true })
  const offered: string[] = []
  child.on('message', (message: { offered?: string }) => { if (message.offered) offered.push(message.offered) })
  const timer = setTimeout(() => child.kill(), 90_000)
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => code === 0 ? resolve()
      : reject(new Error(`Outreach sender exited ${code ?? signal}`)))
  }).finally(() => clearTimeout(timer))
  return { child, done, offered }
}

/** Two OS processes overlap on one batch in Postgres. No customer/provider is contacted. */
export const runOutreachMultiSmoke = async (prisma: PrismaClient): Promise<void> => {
  const organization = await prisma.organization.create({ data: { name: `Outreach multi ${randomUUID()}` } })
  let userId: string | null = null
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Outreach' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Outreach' } })
    const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Sender' } })
    userId = user.id
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: organization.id, teamId: team.id,
      provider: 'sms', externalAccountId: randomUUID(), address: '+447700900100', label: 'Smoke', status: 'active' } })
    await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: user.id,
      grantedByUserId: user.id, role: 'manager' } })
    const scope = { organizationId: organization.id, teamId: team.id, userId: user.id }
    const created = await createOutreachBatch(prisma, scope, { name: 'Concurrent send', endpointId: endpoint.id,
      purpose: 'service', body: 'Ahoj {{first_name}}', audience: { kind: 'addresses',
        items: [1, 2, 3].map((index) => ({ to: `+44770090000${index}`, name: `Jana ${index}` })) } }, { status: 'draft' })
    let batch = await beginOutreachAudience(prisma, scope, created.id, null)
    for (;;) {
      const progress = outreachAudienceProgress(batch)!
      const step = await nextOutreachAudienceStep(prisma, batch, progress, 50)
      batch = await commitOutreachAudienceStep(prisma, scope, batch.id, { ...progress, revision: batch.revision },
        step.kind === 'direct'
          ? { candidates: step.candidates, looked: step.candidates.length,
            next: step.next, noAddress: 0, restricted: 0 }
          : { candidates: [], looked: 0, next: null, noAddress: 0, restricted: 0 })
      if (step.kind !== 'direct') break
    }
    await prepareOutreachRenderings(prisma, scope, batch.id, {})
    const capture: OutreachAuthorityCapture = async () => ({ decision: { status: 'allowed', recheckBy: null,
      entitlements: { kind: 'local', organizationId: organization.id, userId: user.id } },
    origin: { fixture: 'multi-smoke' } })
    const admitted = await admitOutreachBatch(prisma, scope, { batchId: batch.id,
      actorContext: { fixture: 'actor' } as unknown as AuthorizedActionContext }, new Date(), { capture })
    const conversation = await prisma.commsConversation.create({ data: { organizationId: organization.id,
      topic: 'Outreach multi smoke' } })
    const job = { batchId: batch.id, authorityEpochId: admitted.currentAuthorityId! }
    const first = sender(job, conversation.id, true)
    let second: ReturnType<typeof sender> | null = null
    try {
      await Promise.race([once(first.child, 'message', { signal: AbortSignal.timeout(60_000) }),
        first.done.then(() => { throw new Error('Sender ended before reaching the provider') })])
      second = sender(job, conversation.id, false)
      await second.done
      assert.deepEqual(second.offered, [], 'an overlapping process cannot steal active recipient claims')
    } finally {
      if (first.child.connected) first.child.send({ release: true })
      await first.done
    }
    assert.deepEqual([...first.offered, ...(second?.offered ?? [])].sort(),
      ['+447700900001', '+447700900002', '+447700900003'])
    const stored = await prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id } })
    assert.deepEqual([stored.status, stored.sentCount], ['sent', 3])
    assert.equal(await prisma.commsMessage.count({ where: { outreachRecipient: { batchId: batch.id } } }), 3)
  } finally {
    const batches = await prisma.outreachBatch.findMany({ where: { organizationId: organization.id },
      select: { id: true } })
    for (const batch of batches) await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE topic = ${OUTREACH_SEND_TOPIC} AND payload->>'batchId' = ${batch.id}`)
    await prisma.organization.delete({ where: { id: organization.id } })
    if (userId) await prisma.user.delete({ where: { id: userId } })
  }
}
