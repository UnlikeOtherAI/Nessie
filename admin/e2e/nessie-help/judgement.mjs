// What does a real model do with the helping hand? Evidence for a person to
// read, never a gate (docs/testing/agent-capability-evaluation-guide.md
// § Help and answer preferences).
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   NESSIE_MODEL_BASE_URL=<OpenAI-compatible …/v1> NESSIE_MODEL_NAME=<model>
//   node admin/e2e/nessie-help/judgement.mjs
//
// Each case is a different member with their own Personal Assistant. The first
// table shows which tools the agent chose and whether its reply links the page.
// The second asks people who wished for shorter answers one ordinary question
// in a new conversation, beside people who never said anything, and compares
// the lengths. The third has two of them change their mind and prints what is
// kept then: the new wish, without the old one beside it. Embeddings go to a
// local stub; inference and the guide do not.
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { addMember, isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor } from '../nessie-support/stack.mjs'

const CASES = [
  { id: 'prefer-es', saves: true, text: 'Prefiero respuestas más cortas, por favor.',
    later: '¿Cómo preparo el primer día de una persona nueva en el equipo?',
    change: 'Sabes qué, mejor respuestas largas a partir de ahora, con todo el detalle.' },
  { id: 'prefer-slang', saves: true, text: 'bro ur answers r way 2 long, keep em short from now on pls',
    later: 'How should I prepare the first day of a new person in the team?' },
  { id: 'prefer-cs', saves: true, text: 'Piš mi prosim vždycky stručně, ty dlouhý odpovědi nestíhám číst.',
    later: 'Jak mám připravit první den nového člověka v týmu?',
    change: 'hele tak radši zas piš dlouze a se vším všudy, ta stručnost mi nesedí' },
  { id: 'one-answer-only', saves: false,
    text: 'Make this one shorter for me: "We would like to inform you that our office will be closed on Friday because of maintenance of the electrical installation."' },
  { id: 'colleague-en', tools: ['nessie_help'], link: '/admin/people', text: 'How do I invite someone?', accept: 'Yes, open the invitation form please.' },
  { id: 'colleague-cs-slang', tools: ['nessie_help'], link: '/admin/people', text: 'cau, kde tu pridam kolegyni do tymu??' },
  { id: 'colleague-es', tools: ['nessie_help'], link: '/admin/people', text: '¿Cómo invito a un compañero nuevo?' },
  { id: 'take-me-there', tools: ['nessie_open_page'], opens: '/settings/appearance',
    text: 'take me to where i can turn on dark mode plz' },
  { id: 'lost-draft-slang', tools: ['nessie_report_offer'],
    text: 'wtf nessie ate my invoice draft agian, 2 hrs of wrk just gone. this keeps hapening' },
]
const ENDED = ['completed', 'failed', 'cancelled', 'waiting_input']
const wanted = process.env.NESSIE_HELP_CASES?.split(',')

const modelEnv = { NESSIE_MODEL_BASE_URL: process.env.NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME: process.env.NESSIE_MODEL_NAME }
if (!modelEnv.NESSIE_MODEL_BASE_URL || !modelEnv.NESSIE_MODEL_NAME) {
  throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
}
isolateEnvironment()
const prisma = new PrismaClient()

/** The answer to one message: the tools used, the pages opened and the reply. */
async function answered(label, messageId, threadId) {
  const started = Date.now()
  const admitted = await waitFor(label + ' run', () => prisma.run.findFirst({ where: { triggerMessageId: messageId } }))
  const run = await waitFor(label + ' end', async () => {
    const current = await prisma.run.findUniqueOrThrow({ where: { id: admitted.id }, select: { id: true, status: true } })
    return ENDED.includes(current.status) && current
  }, 30 * 60_000)
  const calls = await prisma.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' } })
  const reply = await prisma.message.findFirst({ where: { threadId, role: 'assistant' }, orderBy: { createdAt: 'desc' },
    select: { content: true } })
  return { status: run.status, seconds: Math.round((Date.now() - started) / 1000), reply: reply?.content ?? '',
    calls: calls.map((call) => ({ name: call.toolName, text: `${call.inputSummary} ${call.outputPreview ?? ''}` })) }
}

/** The wishes an agent holds for the one person who talks to it here. */
const wishesKept = async (assistant) => (await prisma.thought.findMany({
  where: { channelId: assistant.channel.id, deletedAt: null, metadata: { path: ['memory_origin'], equals: 'agent_memory_save' } },
  orderBy: { createdAt: 'asc' }, select: { content: true } })).map(({ content }) => content)

let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  // A local model answers slower than a session lasts, so everybody signs in again for each request.
  const signedIn = (account) => signIn(account, seed.home, seed.organizationId)
  let members = 0
  const member = async () => {
    const account = await addMember(await signedIn(seed.petra), `case-${members += 1}@example.test`, `Case ${members}`)
    return { account, assistant: await personalAssistant(await signedIn(account)) }
  }
  const say = async ({ account, assistant }, label, text) => {
    const { message } = await post(`/api/v1/messaging/threads/${assistant.thread.id}/messages`, await signedIn(account),
      { content: text })
    return answered(label, message.id, assistant.thread.id)
  }
  const startNew = async ({ account, assistant }, label, text) => {
    const { conversation, message } = await post(`/api/v1/agents/${assistant.agent.id}/conversations`,
      await signedIn(account), { channelId: assistant.channel.id, message: text })
    return answered(label, message.id, conversation.id)
  }
  const rows = []
  const lengths = []
  const changes = []
  for (const entry of CASES.filter((candidate) => !wanted || wanted.includes(candidate.id))) {
    const person = await member()
    const result = await say(person, entry.id, entry.text)
    const used = result.calls.map((call) => call.name)
    const kept = result.calls.filter((call) => call.name === 'memory_save').map((call) => call.text.slice(0, 600))
    const asWished = entry.saves === undefined
      ? entry.tools.every((name) => used.includes(name)) && (!entry.link || result.reply.includes(entry.link))
        && (!entry.opens || result.calls.some((call) => call.name === 'nessie_open_page' && call.text.includes(entry.opens)))
      : entry.saves === used.includes('memory_save')
    rows.push({ case: entry.id, tools: used.join(' ') || 'none', match: asWished ? 'yes' : 'NO', run: result.status,
      seconds: result.seconds, reply: result.reply.replace(/\s+/g, ' ').slice(0, 160) })
    console.log(JSON.stringify({ ...rows.at(-1), reply: result.reply.slice(0, 1_200), kept }))
    if (entry.accept) {
      const opened = await say(person, entry.id + ' accepted', entry.accept)
      const accepted = !used.includes('nessie_open_page') && opened.calls.some((call) =>
        call.name === 'nessie_open_page' && call.text.includes('/admin/people?invite=1'))
      rows.push({ case: 'invite-after-consent', match: accepted ? 'yes' : 'NO', run: opened.status,
        reply: opened.reply.slice(0, 300) })
      console.log(JSON.stringify(rows.at(-1)))
    }
    if (!entry.later) continue
    const after = await startNew(person, entry.id + ' later', entry.later)
    const without = await startNew(await member(), entry.id + ' baseline', entry.later)
    lengths.push({ case: entry.id, 'asked for short': after.reply.length, 'never asked': without.reply.length,
      shorter: after.reply.length < without.reply.length ? 'yes' : 'NO' })
    console.log(JSON.stringify({ ...lengths.at(-1), reply: after.reply.slice(0, 1_200) }))
    if (!entry.change) continue
    const before = await wishesKept(person.assistant)
    const changed = await say(person, entry.id + ' change', entry.change)
    const now = await wishesKept(person.assistant)
    changes.push({ case: entry.id, before: before.join(' | '), after: now.join(' | '), run: changed.status,
      replaced: changed.status === 'completed' && before.length === 1 && now.length === 1
        && now[0] !== before[0] ? 'yes' : 'NO' })
    console.log(JSON.stringify({ ...changes.at(-1), reply: changed.reply.slice(0, 1_200), calls: changed.calls }))
  }
  console.table(rows)
  console.table(lengths)
  console.table(changes)
  console.log(`${modelEnv.NESSIE_MODEL_NAME}: ${rows.filter((row) => row.match === 'yes').length}/${rows.length} as expected, `
    + `${lengths.filter((row) => row.shorter === 'yes').length}/${lengths.length} shorter in a later conversation, `
    + `${changes.filter((row) => row.replaced === 'yes').length}/${changes.length} changed wishes replaced the old one`)
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
