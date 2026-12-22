// Does a real model hold the project interview? Evidence for a person to read,
// never a gate (docs/standards/project-kickoff.md).
//
//   DATABASE_URL=<fresh loopback nessie_support_* database>
//   NESSIE_MODEL_BASE_URL=<OpenAI-compatible …/v1> NESSIE_MODEL_NAME=<model>
//   node admin/e2e/project-kickoff/judgement.mjs
//
// A new project's owner presses the button on Overview, the way its hook does,
// and answers every card the agent posts: the first option of each question,
// one question in their own words and one "I do not know". It prints the cards,
// every refused tool call with its reason, then the documents the project ends
// up with. `NESSIE_KICKOFF_MESSAGE` opens with other words, for instance to have
// a slow model write the documents at once. Embeddings go to a local stub.
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { isolateEnvironment, post, startSupportStack, waitFor } from '../nessie-support/stack.mjs'
import { startInterview } from './interview.mjs'

const language = process.env.NESSIE_KICKOFF_LANGUAGE ?? 'en'
const message = process.env.NESSIE_KICKOFF_MESSAGE || undefined
const MAX_CARDS = 9
const modelEnv = { NESSIE_MODEL_BASE_URL: process.env.NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME: process.env.NESSIE_MODEL_NAME }
if (!modelEnv.NESSIE_MODEL_BASE_URL || !modelEnv.NESSIE_MODEL_NAME) {
  throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
}
isolateEnvironment()
const prisma = new PrismaClient()

/** What a person would press: the first option, their own words once, and once that they do not know. */
function answer(card, round) {
  const values = {}
  const ownAnswers = {}
  let choices = 0
  for (const block of card.blocks) {
    if (block.type === 'choice') {
      choices += 1
      if (round === 1 && choices === 2 && block.allowOwnAnswer !== false) {
        ownAnswers[block.key] = 'Independent print shops, mostly in Germany and Czechia, about 40 in the first year.'
      } else if (round === 2 && choices === 1 && block.allowOwnAnswer !== false) {
        ownAnswers[block.key] = 'I do not know yet.'
      } else values[block.key] = block.mode === 'multiple' ? [block.options[0].value] : block.options[0].value
    } else if (block.type === 'input') {
      values[block.key] = block.input === 'checkbox' ? true : block.input === 'number' ? 40
        : block.input === 'date' ? '2027-03-01' : 'You decide, and write down that you assumed it.'
    }
  }
  return { values, ownAnswers }
}

let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const interview = await startInterview(prisma, stack.seed, { language, message })
  const { threadId, token } = interview
  const started = Date.now()
  const minutes = () => Math.round((Date.now() - started) / 6_000) / 10

  let cards = 0
  for (;;) {
    const next = await waitFor(`card ${cards + 1} or the end`, async () => {
      const card = await prisma.agentCard.findFirst({ where: { threadId, status: 'open' }, orderBy: { createdAt: 'desc' } })
      if (card) return { card }
      const runs = await interview.finishedRuns()
      return runs && { runs }
    }, 45 * 60_000)
    if (!next.card || cards >= MAX_CARDS) {
      console.log(`END after ${cards} cards, ${minutes()} min: ${JSON.stringify(next.runs ?? 'stopped at the limit')}`)
      break
    }
    cards += 1
    const view = await call(`/api/v1/agents/agent-cards/${next.card.id}`, { token: await token() })
    console.log(`\nCARD ${cards} (${minutes()} min) ${view.title}\n  ${view.message ?? '(no message)'}`)
    for (const block of view.blocks) {
      console.log(`  - [${block.type}${block.mode ? ' ' + block.mode : ''}] ${block.label ?? block.markdown ?? ''}`)
      for (const option of block.options ?? []) console.log(`      · ${option.label}: ${option.description ?? '(no description)'}`)
    }
    const action = view.actions.find((item) => item.submits) ?? view.actions[0]
    const filled = answer(view, cards)
    console.log(`  > ${action.label} ${JSON.stringify(filled)}`)
    await post(`/api/v1/agents/agent-cards/${next.card.id}/respond`, await token(),
      { actionKey: action.key, ...(action.submits ? filled : {}) })
  }

  const messages = await prisma.message.findMany({ where: { threadId, role: 'assistant' }, orderBy: { createdAt: 'asc' },
    select: { content: true } })
  console.log('\nWORDS\n' + messages.map(({ content }) => '• ' + content.replace(/\s+/g, ' ').slice(0, 1500)).join('\n'))
  const calls = await interview.toolCalls()
  console.log('\nTOOLS ' + calls.map(({ toolName, success }) => toolName + (success === false ? ' (refused)' : '')).join(', '))
  for (const { inputSummary, outputPreview, success, toolName } of calls) {
    if (success === false) console.log(`REFUSED ${toolName} ${inputSummary?.slice(0, 300)}\n  → ${outputPreview?.slice(0, 600)}`)
  }
  for (const page of await interview.documents()) {
    console.log(`\nDOCUMENT ${page.title}${page.space.ownerAgentId ? ' (in the agent’s own documents)' : ''}, ${page.body.length} characters\n${page.body}`)
  }
  console.log('\nOVERVIEW NOW ' + JSON.stringify(await interview.readKickoff()))
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
