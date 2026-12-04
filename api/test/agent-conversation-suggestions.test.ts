import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AgentAccessUnavailableError, type ModelClient, type ModelMessage } from '@nessie/runtime'
import {
  AGENT_HOME_SUGGESTIONS_TOPIC, AgentHomeSuggestionsJobPayloadSchema, type AgentHomeSuggestionsJobPayload,
} from '@nessie/schemas'
import {
  generateAgentConversationSuggestions,
  loadAgentConversationSuggestions,
  SUGGESTION_COOLDOWN_MS,
} from '@nessie/team-admin'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const questions = ['Jak připravíme další verzi?', 'Co zbývá ověřit před vydáním?', 'Který krok mám udělat dnes?']

async function suggestionHome(t: TestContext) {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `suggestions ${suffix}` } })
  const users: string[] = []
  const jobsOfOrg = { topic: AGENT_HOME_SUGGESTIONS_TOPIC, payload: { path: ['organizationId'], equals: org.id } }
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: jobsOfOrg })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'Suggestions', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Suggestions', projectId: project.id } })
  for (const label of ['owner', 'other']) {
    const user = await prisma.user.create({ data: { displayName: label, email: `${label}-${suffix}@example.test` } })
    users.push(user.id)
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  }
  const userId = users[0]!
  await prisma.teamMember.create({ data: { teamId: team.id, userId, role: 'member' } })
  const agent = await prisma.agent.create({ data: {
    name: 'Assistant', organizationId: org.id, projectId: project.id, teamId: team.id,
  } })
  const makeHome = async (owner: string) => {
    const channel = await prisma.channel.create({ data: {
      organizationId: org.id, projectId: project.id, teamId: team.id,
      label: 'Assistant', type: 'dm', visibility: 'private', dmKey: `suggestions:${owner}`,
      members: { create: { userId: owner } }, agentBindings: { create: { agentId: agent.id } },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
    return { channel, thread }
  }
  const home = await makeHome(userId)
  const input = {
    agentId: agent.id, channelId: home.channel.id, organizationId: org.id, teamId: team.id, userId,
    projectId: project.id,
  }
  const clock = { now: new Date('2026-09-26T00:00:00Z') }
  const model: { calls: number; output: unknown; afterInference?: () => Promise<void> } = { calls: 0, output: { questions } }
  const prompts: ModelMessage[][] = []
  const modelClient = { chatJson: async (messages: ModelMessage[]) => {
    model.calls += 1
    prompts.push(messages)
    if (model.afterInference) await model.afterInference()
    return model.output
  } } as unknown as ModelClient
  const load = () => loadAgentConversationSuggestions({ prisma, generationAvailable: true, now: () => clock.now }, input)
  const generated: AgentHomeSuggestionsJobPayload[] = []
  // The worker's half, run the way the queue would: each job once.
  const drain = async () => {
    const jobs = await prisma.queueJob.findMany({ where: jobsOfOrg, orderBy: { enqueuedAt: 'asc' } })
    for (const job of jobs) {
      const payload = AgentHomeSuggestionsJobPayloadSchema.parse(job.payload)
      await generateAgentConversationSuggestions({ prisma, modelClient, now: () => clock.now }, payload)
      generated.push(payload)
      await prisma.queueJob.delete({ where: { id: job.id } })
    }
    return jobs.length
  }
  const refresh = async () => {
    const result = await load()
    await drain()
    return result
  }
  const advance = () => { clock.now = new Date(clock.now.getTime() + SUGGESTION_COOLDOWN_MS) }
  const addMessage = () => prisma.message.create({ data: {
    threadId: home.thread.id, userId, role: 'user', content: 'pls pomoz mi s přípravou další verze, nwm co dál',
  } })
  return { prisma, org, users, userId, agent, home, makeHome, input, clock, model, modelClient,
    prompts, load, drain, refresh, advance, addMessage, generated }
}

databaseTest('suggestion prompts contain only readable personal conversation history', async t => {
  const { prisma, org, users, userId, agent, home, makeHome, clock, model, prompts, refresh, addMessage } = await suggestionHome(t)
  assert.deepEqual((await refresh())?.questions, [], 'empty history uses generic prompts without inference')
  assert.equal(model.calls, 0)
  const message = await addMessage()
  const other = await makeHome(users[1]!)
  await prisma.message.createMany({ data: [
    { threadId: other.thread.id, userId: users[1], role: 'user', content: 'OTHER_PERSON_SECRET' },
    { threadId: home.thread.id, role: 'system', content: 'HIDDEN_TRIGGER' },
    { threadId: home.thread.id, role: 'assistant', content: 'DELETED_REPLY', deletedAt: clock.now },
  ] })
  const restricted = await prisma.message.create({ data: {
    threadId: home.thread.id, agentId: agent.id, role: 'assistant', content: 'RESTRICTED_REPLY',
    basisScopes: { create: { organizationId: org.id, scopeType: 'user', scopeId: userId } },
  } })
  await refresh()
  assert.equal(model.calls, 1)
  const prompt = JSON.stringify(prompts[0])
  assert.ok(prompt.includes(message.content), 'non-English informal history reaches the model unchanged')
  for (const secret of ['OTHER_PERSON_SECRET', 'HIDDEN_TRIGGER', 'DELETED_REPLY', restricted.content]) {
    assert.ok(!prompt.includes(secret), `${secret} never reaches inference`)
  }
})

databaseTest('concurrent suggestion reads enqueue one job and redelivery preserves the saved attempt', async t => {
  const { prisma, org, userId, agent, clock, model, modelClient, load, drain, addMessage, generated } = await suggestionHome(t)
  await addMessage()
  const reads = await Promise.all(Array.from({ length: 6 }, load))
  assert.equal(model.calls, 0, 'the read returns without asking the model')
  assert.ok(reads.every((read) => read?.questions.length === 0),
    'until the worker answers, the stored state is served')
  assert.equal(reads.filter((read) => read?.refreshing).length, 1,
    'the claiming read tells the home to look again soon')
  assert.equal((await load())?.refreshing, true, 'and so does every read while the job is pending')
  assert.equal(await drain(), 1, 'simultaneous tabs/replicas claim once and enqueue one job')
  assert.equal(model.calls, 1)
  const fresh = await load()
  assert.deepEqual(fresh?.questions, questions, 'the next poll shows what the worker saved')
  assert.equal(fresh?.refreshing, false)
  const key = { organizationId: org.id, userId, agentId: agent.id }
  const attempted = (await prisma.agentConversationSuggestions.findUniqueOrThrow({
    where: { organizationId_userId_agentId: key } })).attemptedAt
  await generateAgentConversationSuggestions({ prisma, modelClient, now: () => clock.now }, generated.at(-1)!)
  assert.equal(model.calls, 1, 'a redelivered job whose attempt already saved does nothing')
  assert.deepEqual((await prisma.agentConversationSuggestions.findUniqueOrThrow({
    where: { organizationId_userId_agentId: key } })).attemptedAt, attempted, 'and keeps the window spent')
})

databaseTest('an idle suggestion window waits for new activity and a terminal run', async t => {
  const { prisma, agent, home, model, refresh, advance, addMessage } = await suggestionHome(t)
  await addMessage()
  await refresh()
  advance()
  await refresh()
  assert.equal(model.calls, 1, 'elapsed time without activity never regenerates')
  await prisma.thread.create({ data: { channelId: home.channel.id, agentId: agent.id } })
  const activeRun = await prisma.run.create({ data: {
    agentId: agent.id, threadId: home.thread.id, status: 'running',
  } })
  await refresh()
  assert.equal(model.calls, 1, 'ongoing conversation waits for a terminal run')
  await prisma.run.update({ where: { id: activeRun.id }, data: { status: 'waiting_input' } })
  await refresh()
  assert.equal(model.calls, 2, 'new conversation refreshes; an older run waiting for input does not block it')
})

databaseTest('completed history refreshes exactly one hour after the previous suggestion attempt', async t => {
  const { prisma, agent, home, clock, model, refresh, addMessage } = await suggestionHome(t)
  await addMessage()
  await refresh()
  const activeRun = await prisma.run.create({ data: {
    agentId: agent.id, threadId: home.thread.id, status: 'running',
  } })
  await prisma.run.update({ where: { id: activeRun.id }, data: { status: 'completed', finishedAt: clock.now } })
  await prisma.message.create({ data: {
    threadId: home.thread.id, agentId: agent.id, role: 'assistant', content: 'Here is the completed next-step plan.',
  } })
  await refresh()
  assert.equal(model.calls, 1, 'completion during cooldown keeps cached questions')
  clock.now = new Date(clock.now.getTime() + 59 * 60 * 1000 + 59_999)
  assert.deepEqual((await refresh())?.questions, questions)
  assert.equal(model.calls, 1, 'changed history stays cached until one full hour has passed')
  clock.now = new Date(clock.now.getTime() + 1)
  await refresh()
  assert.equal(model.calls, 2, 'changed history regenerates exactly one hour after the previous attempt')
})

databaseTest('a racing run releases the claimed suggestion window until the run ends', async t => {
  const { prisma, agent, home, model, load, drain, clock, refresh, addMessage } = await suggestionHome(t)
  // A run that starts between the claim and the job: nothing to ask, and the
  // window is handed back, as a read that saw the run would never have spent it.
  await addMessage()
  await prisma.thread.create({ data: { channelId: home.channel.id, agentId: agent.id } })
  await load()
  const racingRun = await prisma.run.create({
    data: { agentId: agent.id, threadId: home.thread.id, status: 'running' },
  })
  await drain()
  assert.equal(model.calls, 0, 'a job never asks while a run is answering')
  await prisma.run.update({ where: { id: racingRun.id }, data: { status: 'completed', finishedAt: clock.now } })
  await refresh()
  assert.equal(model.calls, 1, 'the released window is claimed again once the run ends')
})

databaseTest('edited history, disclosure and membership changes invalidate cached suggestions', async t => {
  const { prisma, org, users, userId, home, model, load, refresh, advance, addMessage, input } = await suggestionHome(t)
  const message = await addMessage()
  await refresh()
  await prisma.message.update({ where: { id: message.id }, data: { content: 'Edited request' } })
  assert.deepEqual((await load())?.questions, [], 'edited source invalidates derived text during cooldown')
  assert.equal(model.calls, 1)
  advance()
  await refresh()
  assert.equal(model.calls, 2)
  await prisma.messageBasisScope.create({ data: {
    messageId: message.id, organizationId: org.id, scopeType: 'user', scopeId: userId,
  } })
  assert.deepEqual((await load())?.questions, [], 'new disclosure scope hides cached text immediately')
  await prisma.messageBasisScope.deleteMany({ where: { messageId: message.id } })
  assert.deepEqual((await load())?.questions, questions)
  await prisma.channelMember.create({ data: { channelId: home.channel.id, userId: users[1]! } })
  assert.equal(await load(), null, 'adding another human invalidates this private home')
  await prisma.channelMember.deleteMany({ where: { channelId: home.channel.id, userId: users[1]! } })
  assert.equal(await loadAgentConversationSuggestions(
    { prisma, generationAvailable: true }, { ...input, userId: users[1]! },
  ), null)
  assert.equal(await loadAgentConversationSuggestions(
    { prisma, generationAvailable: true }, { ...input, organizationId: randomUUID() },
  ), null)
})

databaseTest('invalid suggestion output consumes its window and source revocation prevents publication', async t => {
  const { prisma, org, userId, agent, home, clock, model, load, refresh, advance, addMessage } = await suggestionHome(t)
  const message = await addMessage()
  await refresh()
  // A malformed result consumes its window but never replaces valid questions.
  advance()
  await prisma.thread.create({ data: { channelId: home.channel.id, agentId: agent.id } })
  model.output = { questions: ['duplicate', 'duplicate', 'duplicate'] }
  await refresh()
  const afterFailure = await load()
  assert.deepEqual(afterFailure?.questions, questions)
  assert.equal(afterFailure?.refreshing, true, 'a failed attempt is still awaited briefly')
  clock.now = new Date(clock.now.getTime() + 2 * 60 * 1000)
  assert.equal((await load())?.refreshing, false, 'and stops asking to be polled after two minutes')
  const failedCalls = model.calls
  await refresh()
  assert.equal(model.calls, failedCalls, 'bad output does not create a retry storm')
  advance()
  model.output = { questions }
  model.afterInference = async () => {
    await prisma.message.update({ where: { id: message.id }, data: { deletedAt: clock.now } })
  }
  await refresh()
  assert.deepEqual((await load())?.questions, [], 'revocation during inference cannot publish stale source text')
  delete model.afterInference
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: org.id, userId } }, data: { deactivatedAt: clock.now },
  })
  assert.equal(await load(), null, 'deactivated membership cannot read cache')
})

databaseTest('queued suggestions re-admit the original reader and charge the home project', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `suggestion authority ${suffix}` } })
  const user = await prisma.user.create({ data: { email: `suggestion-authority-${suffix}@example.test` } })
  try {
    const membership = await prisma.organizationMember.create({ data: {
      organizationId: org.id, userId: user.id, role: 'member',
    } })
    const project = await prisma.project.create({ data: { name: 'Home project', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 'Home team', projectId: project.id } })
    const agent = await prisma.agent.create({ data: {
      name: 'Assistant', organizationId: org.id, projectId: project.id, teamId: team.id,
    } })
    const channel = await prisma.channel.create({ data: {
      organizationId: org.id, projectId: project.id, teamId: team.id,
      label: 'Assistant', type: 'dm', visibility: 'private',
      members: { create: { userId: user.id } }, agentBindings: { create: { agentId: agent.id } },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
    await prisma.message.create({ data: {
      threadId: thread.id, userId: user.id, role: 'user', content: 'pls co mám udělat dál?',
    } })
    const input = { organizationId: org.id, teamId: team.id, channelId: channel.id,
      agentId: agent.id, userId: user.id, projectId: randomUUID() }
    const claimed = await loadAgentConversationSuggestions({ prisma, generationAvailable: true }, input)
    assert.equal(claimed?.refreshing, true)
    const job = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: AGENT_HOME_SUGGESTIONS_TOPIC, payload: { path: ['organizationId'], equals: org.id },
    } })
    const payload = AgentHomeSuggestionsJobPayloadSchema.parse(job.payload)
    assert.equal(payload.projectId, project.id, 'the captured project belongs to the DM, not the session')
    let calls = 0
    let revokeDuringInference = false
    const modelClient = { chatJson: async (_messages: unknown, options: { usage: { projectId: string } }) => {
      calls++
      assert.equal(options.usage.projectId, project.id)
      if (revokeDuringInference) await prisma.organizationMember.update({
        where: { id: membership.id }, data: { deactivatedAt: new Date() },
      })
      return { questions }
    } } as unknown as ModelClient
    const generate = () => generateAgentConversationSuggestions({ prisma, modelClient }, payload)
    await assert.rejects(generateAgentConversationSuggestions({ prisma, modelClient,
      humanAuthorityAdmission: { prepare: async () => ({ decision: { status: 'unavailable' } }) },
    }, payload), AgentAccessUnavailableError)
    assert.equal(calls, 0, 'an authority outage keeps the same job retryable without inference')
    await prisma.organizationMember.update({ where: { id: membership.id }, data: { deactivatedAt: new Date() } })
    await generate()
    assert.equal(calls, 0, 'a reader revoked while queued cannot send history to the model')
    await prisma.organizationMember.update({ where: { id: membership.id }, data: { deactivatedAt: null } })
    revokeDuringInference = true
    await generate()
    const key = { organizationId_userId_agentId: {
      organizationId: org.id, userId: user.id, agentId: agent.id,
    } }
    assert.equal((await prisma.agentConversationSuggestions.findUniqueOrThrow({ where: key })).generatedAt, null,
      'revocation during inference withholds the result')
    await prisma.organizationMember.update({ where: { id: membership.id }, data: { deactivatedAt: null } })
    revokeDuringInference = false
    await generate()
    assert.deepEqual((await prisma.agentConversationSuggestions.findUniqueOrThrow({ where: key })).questions, questions)
    await generate()
    assert.equal(calls, 2, 'redelivery after a successful save does not call the model again')
  } finally {
    await prisma.queueJob.deleteMany({ where: {
      topic: AGENT_HOME_SUGGESTIONS_TOPIC, payload: { path: ['organizationId'], equals: org.id },
    } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
