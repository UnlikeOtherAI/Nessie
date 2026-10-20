import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SiteAgentChatInputSchema, SiteAgentChatResponseSchema, SiteAgentModelAnswerSchema,
  type SiteAgentChatInput } from '@nessie/schemas'
import { buildSiteAgentModelMessages } from '../src/services/site-agent-model-contract.js'

const input = (): SiteAgentChatInput => ({
  page: { instanceId: randomUUID(), epoch: randomUUID(), routeTemplate: '/admin/site-agents/new',
    title: 'New site agent', text: 'Product name [r1]. Site address [r2]. Save setup [r3].', tools: [
      { name: 'page_fill', description: 'Fill visible fields', inputSchema: { type: 'object' } },
    ] },
  messages: [
    { role: 'user', content: 'Vyplň jen název, nic neukládej pls.' },
    { role: 'assistant', content: 'I will fill the visible field.' },
  ],
  result: { name: 'page_fill', status: 'dispatched', value: [
    { status: 'dispatched', value: [{ ref: 'r1', status: 'dispatched' }] },
  ] },
})

test('a continued fill keeps the actual human goal and exact nested outcome without exposing field values', () => {
  const turn = input()
  const messages = buildSiteAgentModelMessages(turn, ['Use the visible form controls.'], true)
  assert.deepEqual(messages.slice(1, -1), turn.messages)
  const context = JSON.parse(messages.at(-1)!.content)
  assert.equal(messages.at(-1)!.role, 'user')
  assert.equal(context.latestHumanGoal, turn.messages[0]!.content)
  assert.deepEqual(context.lastToolResult, turn.result)
  assert.deepEqual(context.currentPage, turn.page)
  assert.deepEqual(context.publishedProcedures, ['Use the visible form controls.'])
  // This is a policy contract test, not a claim that a synthetic provider obeyed it.
  assert.match(messages[0]!.content, /browser verified that each field still held the requested value locally/)
  assert.match(messages[0]!.content, /final reply with no action/)
  assert.match(messages[0]!.content, /do not prove completion/)
  assert.match(messages[0]!.content, /not a saved business effect/)
})

test('the newest human request replaces an earlier action goal without interpreting its language', () => {
  const turn = input()
  turn.messages.push({ role: 'user', content: 'teď jen navrhni obecn postup, neklikej nikam' },
    { role: 'assistant', content: 'An earlier assistant plan must not become the goal.' })
  turn.result = { name: 'page_fill', status: 'outcome_unknown', value: [
    { status: 'outcome_unknown', value: [{ ref: 'r1', status: 'outcome_unknown', error: 'value_reverted' }] },
  ] }
  const messages = buildSiteAgentModelMessages(turn, [], true)
  const context = JSON.parse(messages.at(-1)!.content)
  assert.equal(context.latestHumanGoal, turn.messages[2]!.content)
  assert.deepEqual(context.lastToolResult, turn.result)
  assert.match(messages[0]!.content, /put the generic steps in procedureCandidate, not only in reply/)
  assert.match(messages[0]!.content,
    /cannot support a wholly generic procedure, explain that limitation in reply and omit procedureCandidate/)
  assert.match(messages[0]!.content, /explicit Save procedure button alone/)
  const consumer = buildSiteAgentModelMessages(turn, [], false)
  assert.match(consumer[0]!.content, /Teaching is disabled\. Never produce procedureCandidate/)
  assert.doesNotMatch(consumer[0]!.content, /Proposal response shape/)
})

test('the closed model and HTTP schemas preserve a distinct proposal and reject malformed aliases', () => {
  const proposal = { reply: 'Here is a proposal for review.', procedureCandidate: 'Fill the Product name field.' }
  const parsed = SiteAgentModelAnswerSchema.parse(proposal)
  assert.deepEqual(parsed, proposal)
  assert.notEqual(parsed.reply, parsed.procedureCandidate)
  const response = { ...parsed, canTeach: true, observationId: randomUUID(), pageEpoch: randomUUID(),
    pageInstanceId: randomUUID() }
  assert.deepEqual(SiteAgentChatResponseSchema.parse(response), response)
  assert.equal(SiteAgentModelAnswerSchema.safeParse({ ...proposal, procedure: 'Unrecognized alias' }).success, false)
  assert.equal(SiteAgentModelAnswerSchema.safeParse({ ...proposal, procedureCandidate: { text: 'Wrong type' } }).success, false)
  assert.equal(SiteAgentModelAnswerSchema.safeParse({ ...proposal, procedureCandidate: '' }).success, false)
  const turn = input()
  turn.messages = [{ role: 'assistant', content: 'No human request.' }]
  assert.equal(SiteAgentChatInputSchema.safeParse(turn).success, false)
  assert.throws(() => buildSiteAgentModelMessages(turn, [], true), { message: 'SITE_AGENT_HUMAN_GOAL_REQUIRED' })
})
