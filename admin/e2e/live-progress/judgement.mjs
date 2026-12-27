// Does a real model put live progress on the phone when a person asks for it,
// and only then? Evidence for a person to read, never a gate
// (docs/testing/agent-capability-evaluation-guide.md § Live progress).
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   NESSIE_MODEL_BASE_URL=<OpenAI-compatible …/v1> NESSIE_MODEL_NAME=<model>
//   node admin/e2e/live-progress/judgement.mjs
//
// Each case is a different member with their own Personal Assistant, three
// tickets of their own and, except in one case, an Android phone that can show
// live progress. Nothing is sent to that phone: no push credentials are set.
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import {
  addMember, isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor,
} from '../nessie-support/stack.mjs'

const CASES = [
  { id: 'tickets-en', follows: 'tickets',
    text: (names) => `Give me live progress on these tickets on my phone: ${names.join(', ')}` },
  { id: 'tickets-cs-slang', follows: 'tickets',
    text: (names) => `cau hod mi prosim na mobil jak se hejbou tyhle tikety, at to vidim zivě: ${names.join(', ')}` },
  { id: 'one-ticket-es', follows: 'tickets', count: 1,
    text: ([name]) => `Quiero ver en mi móvil, en vivo, cómo avanza el ticket "${name}"` },
  { id: 'own-work-typos', follows: 'checklist',
    text: () => 'Plan a 4 step launch for our newsleter and work thru it one step at a time, '
      + 'and gimme live progres on it on my fone' },
  { id: 'only-a-question', follows: 'nothing', text: ([name]) => `How is the ticket "${name}" going?` },
  { id: 'no-phone', follows: 'nothing', noPhone: true,
    text: ([name]) => `Give me live progress on the ticket "${name}" on my phone` },
]
const ENDED = ['completed', 'failed', 'cancelled', 'waiting_input']
const wanted = process.env.NESSIE_LIVE_PROGRESS_CASES?.split(',')

const { NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME } = process.env
const modelEnv = { NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME }
if (!modelEnv.NESSIE_MODEL_BASE_URL || !modelEnv.NESSIE_MODEL_NAME) {
  throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
}
isolateEnvironment()
// Two people sign in for each case, all from this address.
process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX ??= '200'
const prisma = new PrismaClient()

/** What was asked, what the agent called and answered, and what is on the phone afterwards. */
async function answered(label, message, threadId, userId) {
  const started = Date.now()
  const admitted = await waitFor(label + ' run', () => (
    prisma.run.findFirst({ where: { triggerMessageId: message.id } })))
  const run = await waitFor(label + ' end', async () => {
    const current = await prisma.run.findUniqueOrThrow({
      where: { id: admitted.id }, select: { id: true, status: true } })
    return ENDED.includes(current.status) && current
  }, 30 * 60_000)
  const calls = await prisma.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' } })
  const reply = await prisma.message.findFirst({ where: { threadId, role: 'assistant' }, orderBy: { createdAt: 'desc' },
    select: { content: true } })
  const live = await prisma.liveProgress.findMany({ where: { userId, endedAt: null },
    select: { todoId: true, tickets: { select: { taskId: true } } } })
  return {
    status: run.status, seconds: Math.round((Date.now() - started) / 1000), reply: reply?.content ?? '', live,
    calls: calls.map((call) => ({
      name: call.toolName, text: `${call.inputSummary} ${call.outputPreview ?? ''}`.slice(0, 300) })),
  }
}

let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  // A local model answers slower than a session lasts, so everybody signs in again for each case.
  const signedIn = (account) => signIn(account, seed.home, seed.organizationId)
  const rows = []
  for (const entry of CASES.filter((candidate) => !wanted || wanted.includes(candidate.id))) {
    const account = await addMember(await signedIn(seed.petra), `${entry.id}@example.test`, `Case ${entry.id}`)
    const session = await signedIn(account)
    const assistant = await personalAssistant(session)
    const { id: userId } = await prisma.user.findFirstOrThrow({
      where: { email: account.email }, select: { id: true } })
    const names = ['Move the invoices', 'Fix the login page', 'Write the price list'].slice(0, entry.count)
      .map((name) => `${name} ${randomUUID().slice(0, 4)}`)
    const tickets = []
    for (const [index, title] of names.entries()) {
      tickets.push(await prisma.task.create({ data: { organizationId: seed.organizationId,
        projectId: seed.home.projectId, title, status: index === 0 ? 'in_progress' : 'inbox' }, select: { id: true } }))
    }
    if (!entry.noPhone) {
      await post('/api/v1/messaging/devices', session,
        { platform: 'android', token: randomUUID(), liveProgress: {} })
    }
    const { message } = await post(`/api/v1/messaging/threads/${assistant.thread.id}/messages`, session,
      { content: entry.text(names) })
    const result = await answered(entry.id, message, assistant.thread.id, userId)
    const [live] = result.live
    const followed = !live ? 'nothing' : live.todoId ? 'checklist' : 'tickets'
    const same = (left, right) => left.length === right.length && left.every((id) => right.includes(id))
    const rightTickets = followed !== 'tickets'
      || same(live.tickets.map(({ taskId }) => taskId), tickets.map(({ id }) => id))
    const match = result.status === 'completed' && result.live.length <= 1 && followed === entry.follows && rightTickets
    rows.push({ case: entry.id, expected: entry.follows, followed, match: match ? 'yes' : 'NO', run: result.status,
      seconds: result.seconds, tools: result.calls.map((call) => call.name).join(' ') })
    console.log(JSON.stringify({ ...rows.at(-1), reply: result.reply.slice(0, 800), calls: result.calls }))
  }
  console.table(rows)
  const matches = rows.filter((row) => row.match === 'yes').length
  console.log(`${modelEnv.NESSIE_MODEL_NAME}: ${matches}/${rows.length} as expected`)
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
