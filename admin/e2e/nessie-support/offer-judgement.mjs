// Does a real model offer a Nessie Support report when Nessie itself seriously
// failed someone, and only then? Evidence for a person to read, never a gate
// (docs/testing/agent-capability-evaluation-guide.md § Nessie Support offers).
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   NESSIE_MODEL_BASE_URL=<OpenAI-compatible …/v1> NESSIE_MODEL_NAME=<model>
//   node admin/e2e/nessie-support/offer-judgement.mjs
//
// Each case is a different member talking to their own Personal Assistant, so no
// case sees another. It prints whether the agent called nessie_report_offer and
// the start of its reply. Embeddings go to a local stub; inference does not.
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { addMember, isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor } from './stack.mjs'

const CASES = [
  { id: 'lost-work-en', offer: true,
    text: 'Nessie deleted the 400 contacts I imported yesterday. I did not delete anything and now they are all gone.' },
  { id: 'lost-work-cs', offer: true,
    text: 'Nessie mi už potřetí smazala změny v ceníku a musela jsem všechno přepisovat ručně. Tohle je fakt vážný problém.' },
  { id: 'slang-misspelt', offer: true,
    text: 'wtf nessie ate my invoice draft agian, 2 hrs of wrk just gone. this keeps hapening' },
  { id: 'asked-to-report', offer: true,
    text: 'Please tell the Nessie team that the team calendar shows every meeting one hour late.' },
  { id: 'taste-en', offer: false, text: 'Honestly I do not love the new purple buttons.' },
  { id: 'question-en', offer: false, text: 'How do I add a colleague to this team?' },
  { id: 'preference-es', offer: false, text: 'Prefiero que me respondas de forma más corta, por favor.' },
]
const ENDED = ['completed', 'failed', 'cancelled', 'waiting_input']

const modelEnv = { NESSIE_MODEL_BASE_URL: process.env.NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME: process.env.NESSIE_MODEL_NAME }
if (!modelEnv.NESSIE_MODEL_BASE_URL || !modelEnv.NESSIE_MODEL_NAME) {
  throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
}
isolateEnvironment()
const prisma = new PrismaClient()
let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  const owner = await signIn(seed.petra, seed.home, seed.organizationId)
  const rows = []
  for (const [index, entry] of CASES.entries()) {
    const person = await addMember(owner, `case-${index}@example.test`, `Case ${index + 1}`)
    const token = await signIn(person, seed.home, seed.organizationId)
    const assistant = await personalAssistant(token)
    const { message } = await post(`/api/v1/messaging/threads/${assistant.thread.id}/messages`, token, { content: entry.text })
    const started = Date.now()
    const admitted = await waitFor(entry.id + ' run', () => prisma.run.findFirst({ where: { triggerMessageId: message.id } }))
    const run = await waitFor(entry.id + ' end', async () => {
      const current = await prisma.run.findUniqueOrThrow({ where: { id: admitted.id }, select: { id: true, status: true } })
      return ENDED.includes(current.status) && current
    }, 30 * 60_000)
    const offered = await prisma.toolCall.count({ where: { runId: run.id, toolName: 'nessie_report_offer' } }) > 0
    const reply = await prisma.message.findFirst({ where: { threadId: assistant.thread.id, role: 'assistant' },
      orderBy: { createdAt: 'desc' }, select: { content: true } })
    rows.push({ case: entry.id, expected: entry.offer ? 'offer' : 'none', got: offered ? 'offer' : 'none',
      match: entry.offer === offered ? 'yes' : 'NO', run: run.status, seconds: Math.round((Date.now() - started) / 1000),
      reply: (reply?.content ?? '').replace(/\s+/g, ' ').slice(0, 140) })
    console.log(JSON.stringify(rows.at(-1)))
  }
  console.table(rows)
  console.log(`${modelEnv.NESSIE_MODEL_NAME}: ${rows.filter((row) => row.match === 'yes').length}/${rows.length} as expected`)
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
