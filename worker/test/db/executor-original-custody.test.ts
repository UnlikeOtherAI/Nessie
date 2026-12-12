import assert from 'node:assert/strict'
import test from 'node:test'
import { originalCodingFixture } from '../../../packages/executor-manage/test/original-coding-fixture.js'
import { mintPrivateAssignmentProof } from '../../../packages/executor-manage/test/private-assignment-fixture.js'
import { codingSessionsOffer } from '../../src/run/executor-coding-sessions.js'

if (!process.env.DATABASE_URL) throw new Error('WORKER_ORIGINAL_CUSTODY_REQUIRES_ISOLATED_DATABASE')

test('actual worker offers require the live owner and the original generation, never another person', async () => {
  const f = await originalCodingFixture()
  try {
    const bound = await f.bind()
    const bindings = await f.prisma.executorBinding.findMany({ where: { id: bound.bindingId },
      include: { capabilityRevision: true, executor: true } })
    const offer = await codingSessionsOffer(f.prisma, bindings, true, f.owner)
    assert.equal(offer?.bindingId, bound.bindingId)
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    assert.equal((await codingSessionsOffer(f.prisma, bindings, true, phone))?.bindingId, bound.bindingId,
      'another live sign-in of the owner is still the owner')
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.owner.actionContext.uoaIdentity!.assuranceCredentialId! },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    assert.equal((await codingSessionsOffer(f.prisma, bindings, true, phone))?.bindingId, bound.bindingId,
      'the pairing sign-in expiring does not drop the coding tools')
    assert.equal(await codingSessionsOffer(f.prisma, bindings, true, await f.actorFor(f.memberId)), null,
      'another person never gets the owner\'s coding tools')
    assert.equal(await codingSessionsOffer(f.prisma, bindings.map(binding => ({ ...binding,
      originalOwnerGeneration: null })), true, phone), null)
    f.allowed.delete(f.ownerId)
    assert.equal(await codingSessionsOffer(f.prisma, bindings, true, phone), null,
      'each offer reconsumes current membership/custody instead of trusting a past candidate')
  } finally { await f.cleanup() }
})
