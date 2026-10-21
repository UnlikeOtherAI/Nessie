import assert from 'node:assert/strict'
import test from 'node:test'
import { sendLiveMessage, waitForLiveProcedureProposal } from './turn.mjs'

const publicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const response = (frame, { method = 'POST', suffix = 'chat', finished = async () => null } = {}) => ({
  request: () => ({ method: () => method, frame: () => frame }),
  url: () => `https://app.example.test/api/site-agent/embed/${publicId}/${suffix}`,
  finished, json: () => assert.fail('chat response bodies stay with the receipt projection'),
})

test('a fast completed turn is observed before clicking without waiting for a transient Stop control', async () => {
  const order = []
  let deliver, matches, frame
  const page = { waitForResponse: (predicate, options) => {
    assert.equal(options.timeout, 300_000)
    order.push('listen'); matches = predicate
    return new Promise((resolve) => { deliver = resolve })
  } }
  frame = { getByRole: (role, { name }) => ({
    fill: async () => { assert.equal(role, 'textbox'); order.push('fill') },
    click: async () => {
      assert.equal(name, 'Send'); order.push('click')
      assert.equal(matches(response(frame, { method: 'OPTIONS' })), false)
      assert.equal(matches(response(frame, { suffix: 'procedures' })), false)
      assert.equal(matches(response({})), false)
      const complete = response(frame, { finished: async () => { order.push('finished'); return null } })
      assert.equal(matches(complete), true)
      deliver(complete)
    },
  }) }
  await sendLiveMessage({ page, frame, publicId, message: 'Prepare the visible draft.', messageLabel: 'Message', sendLabel: 'Send' })
  assert.deepEqual(order, ['fill', 'listen', 'click', 'finished'])
})

test('missing or unfinished chat responses fail with a content-free finite code', async () => {
  const frame = { getByRole: () => ({ fill: async () => {}, click: async () => {} }) }
  for (const page of [{ waitForResponse: async () => { throw new Error('PRIVATE_SENTINEL') } },
    { waitForResponse: async () => response(frame, { finished: async () => new Error('PRIVATE_SENTINEL') }) }]) {
    await assert.rejects(sendLiveMessage({ page, frame, publicId, message: 'Prepare the visible draft.',
      messageLabel: 'Message', sendLabel: 'Send' }), { message: 'CHAT_RESPONSE_INCOMPLETE', code: 'CHAT_RESPONSE_INCOMPLETE' })
  }
})

const proposalReceipt = (fields = {}) => ({ operation: 'chat', method: 'POST', status: 200,
  canTeach: true, procedureCandidatePresent: true, replyPresent: true, ...fields })

test('proposal diagnostics distinguish missing output from a present proposal with no visible card', async () => {
  let waits = 0
  const frame = { getByTestId: (id) => {
    assert.equal(id, 'site-agent-procedure')
    return { waitFor: async (options) => {
      waits++
      assert.deepEqual(options, { state: 'visible', timeout: 45_000 })
      throw new Error('PRIVATE_PLAYWRIGHT_DETAIL')
    } }
  } }
  await assert.rejects(waitForLiveProcedureProposal({ frame,
    receipts: [proposalReceipt({ procedureCandidatePresent: false })] }),
  { message: 'PROCEDURE_PROPOSAL_MISSING', code: 'PROCEDURE_PROPOSAL_MISSING' })
  assert.equal(waits, 0)
  await assert.rejects(waitForLiveProcedureProposal({ frame, receipts: [proposalReceipt()] }),
    { message: 'PROCEDURE_PROPOSAL_NOT_VISIBLE', code: 'PROCEDURE_PROPOSAL_NOT_VISIBLE' })
  assert.equal(waits, 1)
})

test('only the current completed POST answer can prove proposal presence and teacher admission', async () => {
  let waits = 0
  const frame = { getByTestId: () => ({ waitFor: async () => { waits++ } }) }
  for (const last of [proposalReceipt({ status: 502, procedureCandidatePresent: undefined }),
    proposalReceipt({ procedureCandidatePresent: undefined })]) {
    await assert.rejects(waitForLiveProcedureProposal({ frame, receipts: [proposalReceipt(), last] }),
      { code: 'PROCEDURE_PROPOSAL_RESPONSE_UNAVAILABLE' })
  }
  await assert.rejects(waitForLiveProcedureProposal({ frame, receipts: [] }),
    { code: 'PROCEDURE_PROPOSAL_RESPONSE_UNAVAILABLE' })
  await assert.rejects(waitForLiveProcedureProposal({ frame, receipts: [proposalReceipt({ canTeach: false })] }),
    { code: 'PROCEDURE_TEACHER_UNAVAILABLE' })
  assert.equal(waits, 0)
  const expected = proposalReceipt()
  assert.equal(await waitForLiveProcedureProposal({ frame,
    receipts: [expected, { operation: 'page', method: 'POST', status: 200 },
      proposalReceipt({ method: 'OPTIONS', status: 204 })] }), expected)
  assert.equal(waits, 1)
})
