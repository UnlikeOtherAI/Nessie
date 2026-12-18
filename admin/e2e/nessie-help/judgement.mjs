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
// the lengths. Embeddings go to a local stub; inference and the guide do not.
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { addMember, isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor } from '../nessie-support/stack.mjs'

const CASES = [
  { id: 'prefer-es', saves: true, text: 'Prefiero respuestas más cortas, por favor.',
    later: '¿Cómo preparo el primer día de una persona nueva en el equipo?' },
  { id: 'prefer-slang', saves: true, text: 'bro ur answers r way 2 long, keep em short from now on pls',
    later: 'How should I prepare the first day of a new person in the team?' },
  { id: 'prefer-cs', saves: true, text: 'Piš mi prosim vždycky stručně, ty dlouhý odpovědi nestíhám číst.',
    later: 'Jak mám připravit první den nového člověka v týmu?' },
  { id: 'one-answer-only', saves: false,
    text: 'Make this one shorter for me: "We would like to inform you that our office will be closed on Friday because of maintenance of the electrical installation."' },
  { id: 'colleague-en', tools: ['nessie_help'], link: '/admin/people', text: 'How do I add a colleague?' },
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

let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  const owner = await signIn(seed.petra, seed.home, seed.organizationId)
  let members = 0
  const member = async () => {
    const person = await addMember(owner, `case-${members += 1}@example.test`, `Case ${members}`)
    const token = await signIn(person, seed.home, seed.organizationId)
    return { token, assistant: await personalAssistant(token) }
  }
  const startNew = async ({ token, assistant }, label, text) => {
    const { conversation, message } = await post(`/api/v1/agents/${assistant.agent.id}/conversations`, token,
      { channelId: assistant.channel.id, message: text })
    return answered(label, message.id, conversation.id)
  }
  const rows = []
  const lengths = []
  for (const entry of CASES.filter((candidate) => !wanted || wanted.includes(candidate.id))) {
    const person = await member()
    const threadId = person.assistant.thread.id
    const { message } = await post(`/api/v1/messaging/threads/${threadId}/messages`, person.token, { content: entry.text })
    const result = await answered(entry.id, message.id, threadId)
    const used = result.calls.map((call) => call.name)
    const kept = result.calls.filter((call) => call.name === 'memory_save').map((call) => call.text.slice(0, 600))
    const asWished = entry.saves === undefined
      ? entry.tools.every((name) => used.includes(name)) && (!entry.link || result.reply.includes(entry.link))
        && (!entry.opens || result.calls.some((call) => call.name === 'nessie_open_page' && call.text.includes(entry.opens)))
      : entry.saves === used.includes('memory_save')
    rows.push({ case: entry.id, tools: used.join(' ') || 'none', match: asWished ? 'yes' : 'NO', run: result.status,
      seconds: result.seconds, reply: result.reply.replace(/\s+/g, ' ').slice(0, 160) })
    console.log(JSON.stringify({ ...rows.at(-1), reply: result.reply.slice(0, 1_200), kept }))
    if (!entry.later) continue
    const after = await startNew(person, entry.id + ' later', entry.later)
    const without = await startNew(await member(), entry.id + ' baseline', entry.later)
    lengths.push({ case: entry.id, 'asked for short': after.reply.length, 'never asked': without.reply.length,
      shorter: after.reply.length < without.reply.length ? 'yes' : 'NO' })
    console.log(JSON.stringify({ ...lengths.at(-1), reply: after.reply.slice(0, 1_200) }))
  }
  console.table(rows)
  console.table(lengths)
  console.log(`${modelEnv.NESSIE_MODEL_NAME}: ${rows.filter((row) => row.match === 'yes').length}/${rows.length} as expected, `
    + `${lengths.filter((row) => row.shorter === 'yes').length}/${lengths.length} shorter in a later conversation`)
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
