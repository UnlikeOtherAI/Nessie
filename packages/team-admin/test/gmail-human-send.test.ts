import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatchClaimedDraft, sendDraftForUser } from '../src/gmail-drafts.js'
import { ACTION, ORG, USER, claimedRow, deps, liveDraft, makePrisma, row, routes } from './gmail-draft-test-support.js'

test('a legacy hold without exact human content proof returns to an unsent draft before Gmail', async () => {
  const { prisma, state } = makePrisma(claimedRow({ heldHumanSendFingerprint: null }))
  let calls = 0
  await assert.rejects(dispatchClaimedDraft(prisma, ACTION, deps(() => {
    calls += 1; throw new Error('must not contact Gmail')
  })), /human Send approval/)
  assert.equal(calls, 0)
  assert.equal(state.row.state, 'draft')
  assert.equal(state.row.sendAfter, null)
  assert.equal(state.row.providerDraftId, 'draft-1')
})

test('a held human fingerprint cannot authorize another content revision', async () => {
  const { prisma, state } = makePrisma(claimedRow({ heldHumanSendFingerprint: 'another-content' }))
  await assert.rejects(dispatchClaimedDraft(prisma, ACTION, deps(() => {
    throw new Error('must not contact Gmail')
  })), /human Send approval/)
  assert.equal(state.row.state, 'draft')
})

test('agent proof is checked again after the final provider capture', async () => {
  const { prisma, state } = makePrisma(row())
  let sends = 0
  let checks = 0
  await assert.rejects(sendDraftForUser(prisma, { organizationId: ORG, userId: USER, draftActionId: ACTION,
    authorizeAgentSend: async () => { checks += 1; return checks < 3 } },
  deps(routes(liveDraft(), () => { sends += 1 }))), /human Send approval/)
  assert.equal(checks, 3)
  assert.equal(sends, 0)
  assert.equal(state.row.state, 'draft')
})
