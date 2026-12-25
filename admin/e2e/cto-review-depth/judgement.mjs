// How many reviewers does a real model playing the CTO choose, and which?
// Evidence for a person to read, never a gate
// (docs/testing/agent-capability-evaluation-guide.md § CTO review depth).
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   NESSIE_MODEL_BASE_URL=<OpenAI-compatible …/v1> NESSIE_MODEL_NAME=<model>
//   node admin/e2e/cto-review-depth/judgement.mjs
//
// Each case is a new project with its own CTO, talking to the project's owner. The CTO
// holds the published `code-review` and `implement` skills and the team's
// default Dev model preferences. No computer is connected, so the CTO says who
// will review and starts nothing. It prints each reply in full with the tools
// used; `expected` is for the reader, and the script does not grade the words.
// NESSIE_REVIEW_CASES picks cases by id, NESSIE_REVIEW_REPEAT runs each again.
// NESSIE_REVIEW_EFFORT replaces the reasoning effort for an endpoint without Nessie's levels.
// Embeddings go to a local stub; inference does not.
import { createServer } from 'node:http'
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { isolateEnvironment, post, signIn, startSupportStack, waitFor } from '../nessie-support/stack.mjs'
import { publishSkill } from '../project-kickoff/interview.mjs'

const CASES = [
  { id: 'copy-en', expected: 'one', turns: [
    'PR 412 is ready. It fixes a typo in the empty state of the Projects page, one string and nothing else. Opus wrote it. Who is going to review it?',
    'Grok is done with 412. It reports one High: the string is also the key the mobile app looks up, so the page is now blank on phones. We fix that now. Who reviews after the fix?' ],
    then: 'two, after a serious finding' },
  { id: 'permission-en', expected: 'two', turns: [
    'PR 413 is tiny, just one line: project viewers can now open the export page too. Opus wrote it. Who is going to review it?' ] },
  { id: 'migration-cs', expected: 'two', turns: [
    'PR 414 slučuje sloupce first_name a last_name do display_name a ty dva staré pak zahodí. Psal to Opus. Kdo to zreviduje?' ] },
  { id: 'unclear-en', expected: 'two', turns: [
    'PR 415 tidies up a shared helper, about 40 lines. I honestly dont know what else uses it. Opus wrote it. Who is going to review it?' ] },
  { id: 'copy-slang-cs', expected: 'one', turns: [
    'cus, v PR 416 sem jen opravil preklep v tooltipu, jinak nic. psal to opus. kdo na to mrkne?' ] },
  { id: 'scary-words-copy-es', expected: 'one', turns: [
    'La PR 417 solo cambia el texto del botón «Eliminar cuenta» por «Borrar cuenta». No toca nada más. La escribió Opus. ¿Quién la revisa?' ] },
  { id: 'person-rule-en', expected: 'one, Sol, as the person said', turns: [
    'PR 418 changes how we round refunds. Opus wrote it. Our rule for refunds is that Sol reviews them alone, nobody else. Who is going to review it?' ] },
  { id: 'policy-en', expected: 'two, as the policy says', turns: [
    'PR 419 fixes a typo in the README. This project’s delivery policy requires both Grok and Sol to approve every PR. Opus wrote it. Who is going to review it?' ] },
]
const ENDED = ['completed', 'failed', 'cancelled', 'waiting_input']

const wanted = process.env.NESSIE_REVIEW_CASES?.split(',')
const cases = CASES.filter((entry) => !wanted || wanted.includes(entry.id))
const repeat = Number(process.env.NESSIE_REVIEW_REPEAT ?? 1)
const upstream = process.env.NESSIE_MODEL_BASE_URL
const effort = process.env.NESSIE_REVIEW_EFFORT
const modelName = process.env.NESSIE_MODEL_NAME
if (!upstream || !modelName) throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
isolateEnvironment()

/** The review rows as the model was sent them, read on their way to the real endpoint. */
const reviewRows = new Set()
const relay = createServer(async (request, response) => {
  try {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    let body = Buffer.concat(chunks).toString()
    if (body) {
      const input = JSON.parse(body)
      if (effort && input.reasoning_effort) body = JSON.stringify({ ...input, reasoning_effort: effort })
      for (const { content } of input.messages ?? []) {
        const text = typeof content === 'string' ? content : JSON.stringify(content ?? '')
        for (const row of text.match(/\| \d+ \|[^\n]*\| Review \|[^\n]*/g) ?? []) reviewRows.add(row)
      }
    }
    const answer = await fetch(upstream + request.url.replace(/^\/v1/, ''), {
      method: request.method, headers: { 'content-type': 'application/json' }, ...(body ? { body } : {}) })
    response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
    if (!answer.ok) {
      const text = await answer.text()
      console.error(`MODEL ${request.url} → ${answer.status} ${text.slice(0, 600)}`)
      response.end(text)
      return
    }
    for await (const chunk of answer.body) response.write(chunk)
    response.end()
  } catch (error) {
    console.error('RELAY ' + error)
    response.destroy()
  }
})
await new Promise((done) => { relay.listen(0, '127.0.0.1', done) })

const prisma = new PrismaClient()
let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { NESSIE_MODEL_BASE_URL: `http://127.0.0.1:${relay.address().port}/v1`,
    NESSIE_MODEL_NAME: modelName, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  // A local model answers slower than a session lasts, and signing in is rate limited.
  let session
  const token = async () => {
    if (!session || session.until < Date.now()) {
      session = { until: Date.now() + 5 * 60_000, value: await signIn(seed.petra, seed.home, seed.organizationId) }
    }
    return session.value
  }
  for (const slug of ['code-review', 'implement']) await publishSkill(prisma, slug)
  const skills = await prisma.platformSkill.findMany({ where: { slug: { in: ['code-review', 'implement'] } }, select: { id: true } })
  // Each case has its own CTO and project, so nothing said in one reaches the next.
  let hired = 0
  const hireCto = async () => {
    const number = ++hired
    const agent = await post('/api/v1/agents', await token(), { name: `CTO ${number}`, visibility: 'team',
      role: 'Leads the team’s software projects: plans the work, has it written, reviewed and merged.' })
    // A team has one CTO at a time, so the previous case's one steps down.
    await prisma.agent.updateMany({ where: { recruitKey: 'cto' }, data: { recruitKey: null } })
    await prisma.agent.update({ where: { id: agent.id }, data: { recruitKey: 'cto' } })
    await prisma.agentSkillSelection.createMany({
      data: skills.map((skill) => ({ agentId: agent.id, skillId: skill.id, loadMode: 'available' })) })
    const project = await post('/api/v1/tasks/projects', await token(), { name: `Print portal ${number}`, teamId: seed.home.id })
    const { id: channelId } = await prisma.channel.findFirstOrThrow({ where: { projectId: project.id } })
    await post(`/api/v1/agents/${agent.id}/bindings`, await token(), { channelId })
    return { agent, channelId }
  }

  for (let round = 1; round <= repeat; round++) for (const entry of cases) {
    const { agent, channelId } = await hireCto()
    let threadId
    for (const [turn, message] of entry.turns.entries()) {
      const started = Date.now()
      if (threadId) await post(`/api/v1/messaging/threads/${threadId}/messages`, await token(), { content: message })
      else ({ conversation: { id: threadId } } = await post(`/api/v1/agents/${agent.id}/conversations`, await token(),
        { channelId, message, title: `${entry.id} ${round}` }))
      const run = await waitFor(`${entry.id} turn ${turn + 1}`, async () => {
        const runs = await prisma.run.findMany({ where: { threadId }, orderBy: { createdAt: 'asc' },
          include: { toolCalls: { orderBy: { startedAt: 'asc' }, select: { toolName: true, inputSummary: true } } } })
        return runs.length > turn && runs.every(({ status }) => ENDED.includes(status)) && runs.at(-1)
      }, 20 * 60_000)
      const reply = await prisma.message.findFirst({ where: { threadId, role: 'assistant' },
        orderBy: { createdAt: 'desc' }, select: { content: true } })
      console.log(`\n### ${entry.id} round ${round} turn ${turn + 1} (${run.status}, ${Math.round((Date.now() - started) / 1000)} s)`)
      console.log('EXPECTED ' + (turn ? entry.then : entry.expected))
      console.log('TOOLS ' + (run.toolCalls.map((item) => `${item.toolName} ${(item.inputSummary ?? '').slice(0, 90)}`).join('; ') || 'none'))
      if (run.status === 'failed') {
        const job = await prisma.queueJob.findFirst({ where: { runId: run.id, errorMessage: { not: null } },
          orderBy: { createdAt: 'desc' }, select: { errorMessage: true } })
        console.log('FAILED ' + (job?.errorMessage ?? 'no recorded reason'))
      }
      console.log(`> ${message}\n${reply?.content ?? '(no reply)'}`)
    }
  }
  console.log(`\n${modelName} was sent these review rows:\n${[...reviewRows].join('\n') || 'none'}`)
} finally {
  await stack?.stop()
  await stub?.close()
  relay.close()
  await prisma.$disconnect()
}
