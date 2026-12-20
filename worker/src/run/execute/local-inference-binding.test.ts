import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import test from 'node:test'

import { localInferenceUnavailableNotice, persistRunLocalInferenceBinding, resolveRunLocalInferenceBinding } from './local-inference-binding.js'
import { RunFundingChanged } from './subscription-binding.js'

test('a changed agent default cannot move a recovered run to a different funding source', async () => {
  const agent = { provider: 'local/ollama', localInferenceBindingId: 'new' }
  const subscription = { agent, run: { modelSubscriptionId: 'original' } }
  const local = { agent, run: { localInferenceBindingId: 'original' } }
  assert.equal((await resolveRunLocalInferenceBinding({} as never, subscription as never)).kind, 'not-local')
  assert.equal((await resolveRunLocalInferenceBinding({} as never, local as never)).kind, 'unavailable')
})

test('a personal source losing the first pin race requests fresh admission', async () => {
  await assert.rejects(persistRunLocalInferenceBinding({ $executeRaw: async () => 0 } as never, {
    binding: { ...binding, personalInference: {} as never }, runId: 'run-id',
  }), RunFundingChanged)
})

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
    modelSubscriptionId: null, organisationModelPin: { equals: Prisma.DbNull },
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
  const signIn = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: true,
    reason: 'Your sign-in could not be verified', remedy: 'sign-in' })
  assert.match(signIn, /Sign out, sign in again/)
  assert.doesNotMatch(signIn, /Settings → Model/)
})

test('the owner is linked straight to the agent’s Settings → Model; others are told to ask the owner', () => {
  const reason = 'The original local model authority cannot be verified'
  const link = '[Settings → Model](/admin/agents/agent-1?tab=settings)'
  const chooseAgain = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: true, reason,
    remedy: 'choose-again' })
  assert.ok(chooseAgain.includes(`Press Choose again in this agent’s ${link}.`))
  assert.ok(localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: true,
    reason: 'The selected local host is offline' }).includes(`Repair it in this agent’s ${link}.`))
  const other = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: false, reason,
    remedy: 'choose-again' })
  assert.match(other, /Ask this agent’s owner/)
  assert.doesNotMatch(other, /admin\/agents/)
})

test('an owner with no open sign-in is told to sign in, never to choose the model again', () => {
  const reason = 'This agent’s local model needs its owner signed in to Nessie in this team'
  const owner = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: true, reason,
    remedy: 'owner-sign-in' })
  assert.match(owner, /Sign in to Nessie in this team, then send your message again\.$/)
  const teammate = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: false, reason,
    remedy: 'owner-sign-in' })
  assert.match(teammate, /It works again as soon as they sign in\.$/)
  for (const notice of [owner, teammate]) assert.doesNotMatch(notice, /Choose again|Settings → Model|repair/i)
})

test('a computer not shared with the team names who can share it', () => {
  const notice = localInferenceUnavailableNotice({ agentId: 'agent-1', isOwnerViewing: false,
    reason: 'This agent’s model runs on a computer that is not shared with this team', remedy: 'share' })
  assert.match(notice, /Ask its owner to share that computer with everyone in the team\.$/)
  assert.doesNotMatch(notice, /repair/)
})
