import assert from 'node:assert/strict'
import test from 'node:test'

import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { currentTeamAuthority, freshTeamAuthority, readCurrentTeamNotificationRecipient,
  runWithCurrentTeamNotificationRecipient, withoutTeamAuthority } from '@nessie/runtime'
import { captureNotificationRecipientContent } from '../../src/authority/notification-recipient-content.js'
import { resolveAttention } from '../../src/control/attention-dispatch.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const awaitBoundary = async (gate: Promise<void>, effect: Promise<unknown>) => Promise.race([
  gate, effect.then(() => { throw new Error('The original recipient content gate was not reached.') }),
])

test('actual claimed notification keeps original author and independently registered recipient content',
  { timeout: 180_000 }, async (t) => {
    const f = await notificationWorkerFixture()
    const ownPrivate = await f.fixture.agent.create({ data: { organizationId: f.org.id,
      teamId: f.teams[0]!.id, isolationState: 'active', visibility: 'private', ownerUserId: f.recipient.userId,
      name: 'WORKER-RECIPIENT-PRIVATE-SENTINEL' } })
    const projection = async () => {
      const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
      assert.ok(recipient, 'The actual original registered recipient must be admitted.')
      return recipient
    }
    try {
      await t.test('recipient readonly Prisma retains its own private principal rather than the worker author', async () => {
        await f.runJob(async () => {
          assert.equal((await freshTeamAuthority()).scope.authorityKind, 'job_claim')
          assert.throws(captureNotificationRecipientContent, TeamScopeError)
          await withoutTeamAuthority(() => f.run(async () =>
            assert.throws(captureNotificationRecipientContent, TeamScopeError)))
          assert.equal(await f.prisma.agent.findUnique({ where: { id: ownPrivate.id } }), null)
          const recipient = await projection()
          const value = await runWithCurrentTeamNotificationRecipient(recipient, async () => {
            assert.equal(requireAdmittedTeamScope().principalId, f.recipient.userId)
            assert.equal(currentTeamAuthority()!.scope.authorityRef, f.recipient.sid)
            assert.equal((await freshTeamAuthority()).organizationRole, 'admin')
            // The ordinary worker proxy re-enters the author. The recipient facade must not.
            assert.equal(await f.prisma.agent.findUnique({ where: { id: ownPrivate.id } }), null)
            const content = captureNotificationRecipientContent()
            assert.throws(() => content.prisma.agent.update, TeamScopeError)
            assert.throws(() => content.prisma.$transaction, TeamScopeError)
            return (await content.prisma.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })).name
          })
          assert.equal(value, ownPrivate.name)
          assert.equal(requireAdmittedTeamScope().principalId, f.author.userId)
        })
      })
      await t.test('actual attention title, recipient badge and retained fingerprint are reachable under the job', async () => {
        await f.runJob(async () => {
          const initial = await resolveAttention(f.prisma, { alertId: f.alert.id })
          assert.ok(initial)
          assert.equal(initial.copyValues.title, f.task.title)
          assert.equal(initial.alert.userId, f.recipient.userId)
          assert.equal(initial.badge, 1)
          assert.equal(initial.recipient.scope.authorityRef, f.recipient.sid)
          await f.fixture.task.update({ where: { id: f.task.id }, data: { title: 'REPLACEMENT-CONTENT-SENTINEL' } })
          const current = await resolveAttention(f.prisma, { alertId: f.alert.id }, initial.recipient)
          assert.ok(current)
          assert.notEqual(current.body, initial.body)
          await f.fixture.projectMember.deleteMany({ where: { projectId: f.project.id, userId: f.recipient.userId } })
          assert.equal(await resolveAttention(f.prisma, { alertId: f.alert.id }, initial.recipient), null)
          await f.fixture.projectMember.create({ data: { organizationId: f.org.id, teamId: f.teams[0]!.id,
            isolationState: 'active', projectId: f.project.id, userId: f.recipient.userId } })
        })
      })
      await t.test('a copied recipient and same-org sibling registration cannot authorize the worker', async () => {
        const sibling = await f.establish('worker-sibling', f.teams[1]!)
        await f.register(sibling)
        await f.runJob(async () => {
          const original = await projection()
          await assert.rejects(runWithCurrentTeamNotificationRecipient({ ...original }, async () => {
            assert.fail('Copied projections cannot enter recipient content.')
          }), TeamScopeError)
          assert.equal(await readCurrentTeamNotificationRecipient(sibling.userId), null)
        })
      })
      await t.test('settling the original job receipt during held private content refuses its late bytes', async () => {
        const reached = deferred(), release = deferred()
        let originalJobId = ''
        const work = f.runJob(async (jobId) => {
          originalJobId = jobId
          return runWithCurrentTeamNotificationRecipient(await projection(), async () => {
            const content = captureNotificationRecipientContent()
            return content.run(async () => {
              const row = await content.prisma.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })
              reached.resolve(); await release.promise; return row.name
            })
          })
        })
        const refused = assert.rejects(work)
        await awaitBoundary(reached.promise, work)
        assert.equal((await f.offline.query(`UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
          WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`, [originalJobId, f.org.id])).rowCount, 1)
        release.resolve(); await refused
      })
      await t.test('original recipient revocation during a held body cannot follow its registered successor', async () => {
        const reached = deferred(), release = deferred()
        const work = f.runJob(async () => runWithCurrentTeamNotificationRecipient(await projection(), async () => {
          const content = captureNotificationRecipientContent()
          return content.run(async () => {
            const row = await content.prisma.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })
            reached.resolve(); await release.promise; return row.name
          })
        }))
        const refused = assert.rejects(work)
        await awaitBoundary(reached.promise, work)
        const successor = await f.establish('worker-successor', f.teams[0]!, f.recipient.user)
        await f.register(successor)
        await f.fixture.authSession.update({ where: { id: f.recipient.sid }, data: { revokedAt: new Date() } })
        release.resolve(); await refused
        await f.runJob(async () => {
          const current = await projection()
          assert.equal(current.scope.authorityRef, successor.sid)
          await runWithCurrentTeamNotificationRecipient(current, async () => {
            assert.equal((await captureNotificationRecipientContent().prisma.agent
              .findUniqueOrThrow({ where: { id: ownPrivate.id } })).name, ownPrivate.name)
          })
        })
      })
      await t.test('author SID retirement during a held body prevents disclosure despite the live recipient', async () => {
        const reached = deferred(), release = deferred()
        const work = f.runJob(async () => runWithCurrentTeamNotificationRecipient(await projection(), async () => {
          const content = captureNotificationRecipientContent()
          return content.run(async () => {
            const row = await content.prisma.agent.findUniqueOrThrow({ where: { id: ownPrivate.id } })
            reached.resolve(); await release.promise; return row.name
          })
        }))
        const refused = assert.rejects(work)
        await awaitBoundary(reached.promise, work)
        await f.fixture.authSession.update({ where: { id: f.author.sid }, data: { revokedAt: new Date() } })
        release.resolve(); await refused
      })
    } finally { await f.close() }
  })
