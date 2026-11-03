import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import test from 'node:test'

import { localInferenceUnavailableNotice, persistRunLocalInferenceBinding } from './local-inference-binding.js'

const binding = {
  bindingId: 'binding-id',
  hostEpoch: 7,
  hostId: 'host-id',
  manifestDigest: 'a'.repeat(64),
  modelName: 'tiny-local',
  numCtx: 8192,
  revision: 3,
}

test('local admission pins one exact binding before provider selection', async () => {
  type UpdateInput = { data: unknown; where: unknown }
  const updates: UpdateInput[] = []
  const prisma = {
    run: {
      updateMany: async (input: UpdateInput) => {
        updates.push(input)
        return { count: 1 }
      },
    },
  }
  await persistRunLocalInferenceBinding(prisma as never, { binding, runId: 'run-id' })

  assert.deepEqual(updates[0]?.data, {
    modelContextWindowTokens: 8192,
    localInferenceBindingId: 'binding-id',
    localInferenceBindingRevision: 3,
    localInferenceHostEpoch: 7,
    localInferenceHostId: 'host-id',
    localInferenceModelDigest: 'a'.repeat(64),
  })
  assert.deepEqual(updates[0]?.where, {
    id: 'run-id', personalInferenceSnapshot: { equals: Prisma.DbNull },
    OR: [
      {
        localInferenceBindingId: null,
        localInferenceBindingRevision: null,
        localInferenceHostEpoch: null,
        localInferenceHostId: null,
        localInferenceModelDigest: null,
      },
      {
        localInferenceBindingId: 'binding-id',
        localInferenceBindingRevision: 3,
        localInferenceHostEpoch: 7,
        localInferenceHostId: 'host-id',
        localInferenceModelDigest: 'a'.repeat(64),
      },
    ],
  })
})

test('a changed local run pin fails closed', async () => {
  await assert.rejects(
    persistRunLocalInferenceBinding({
      run: { updateMany: async () => ({ count: 0 }) },
    } as never, { binding, runId: 'run-id' }),
    /run pin changed/,
  )
})

test('a refused requester sign-in says to sign in again, not to repair the model choice', () => {
  const signIn = localInferenceUnavailableNotice({ isOwnerViewing: true,
    reason: 'Your sign-in could not be verified', remedy: 'sign-in' })
  assert.match(signIn, /Sign out, sign in again/)
  assert.doesNotMatch(signIn, /Agent Designer/)
  assert.match(localInferenceUnavailableNotice({ isOwnerViewing: true,
    reason: 'The original local model authority cannot be verified' }), /Repair it in Agent Designer → Model\.$/)
})

test('a computer not shared with the team names who can share it', () => {
  const notice = localInferenceUnavailableNotice({ isOwnerViewing: false,
    reason: 'This agent’s model runs on a computer that is not shared with this team', remedy: 'share' })
  assert.match(notice, /Ask its owner to share that computer with everyone in the team\.$/)
  assert.doesNotMatch(notice, /repair/)
})
