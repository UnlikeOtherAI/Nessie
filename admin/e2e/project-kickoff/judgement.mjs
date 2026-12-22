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
// then the documents the project ends up with. Embeddings go to a local stub.
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { isolateEnvironment, post, signIn, startSupportStack, waitFor } from '../nessie-support/stack.mjs'

const MESSAGES = {
  en: 'Grill me about this project. Ask me your questions on cards, a few at a time, then write the answers up as documents in this project.',
  cs: 'Vyzpovídej mě k tomuto projektu. Ptej se na kartách, vždy na pár věcí najednou, a odpovědi pak sepiš jako dokumenty v projektu.',
}
const language = process.env.NESSIE_KICKOFF_LANGUAGE ?? 'en'
const ACTIVE = ['pending', 'running', 'waiting_approval', 'waiting_input']
const MAX_CARDS = 9
const modelEnv = { NESSIE_MODEL_BASE_URL: process.env.NESSIE_MODEL_BASE_URL, NESSIE_MODEL_NAME: process.env.NESSIE_MODEL_NAME }
if (!modelEnv.NESSIE_MODEL_BASE_URL || !modelEnv.NESSIE_MODEL_NAME) {
  throw new Error('Set NESSIE_MODEL_BASE_URL and NESSIE_MODEL_NAME to the model under evaluation')
}
isolateEnvironment()
const prisma = new PrismaClient()

/** The seeded draft, published as it stands. Its review is a different evaluation. */
async function publishSkill(slug) {
  const skill = await prisma.platformSkill.findUniqueOrThrow({ where: { slug }, include: { category: true,
    pages: { where: { kind: 'document' }, include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } } } })
  const release = await prisma.platformSkillRelease.create({ data: {
    skillId: skill.id, name: skill.name, description: skill.description, category: skill.category.name,
    documents: Object.fromEntries(skill.pages.map((page) => [page.path, { pageId: page.id, versionId: page.versions[0].id }])),
  } })
  for (const page of skill.pages) {
    await prisma.platformSkillPage.update({ where: { id: page.id },
      data: { publishedVersionId: page.versions[0].id, status: 'published' } })
  }
  await prisma.platformSkill.update({ where: { id: skill.id }, data: { publishedReleaseId: release.id } })
}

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
        : block.input === 'date' ? '2027-03-01' : 'A small team, three people.'
    }
  }
  return { values, ownAnswers }
}

let stack, stub
try {
  stub = await startCardModel()
  stack = await startSupportStack(prisma, { ...modelEnv, NESSIE_EMBEDDING_BASE_URL: stub.url + '/v1' })
  const { seed } = stack
  // A local model answers slower than a session lasts, and signing in is rate limited: one sign-in serves five minutes.
  let session
  const token = async () => {
    if (!session || session.until < Date.now()) {
      session = { until: Date.now() + 5 * 60_000, value: await signIn(seed.petra, seed.home, seed.organizationId) }
    }
    return session.value
  }
  await publishSkill('grill-me')
  const agent = await post('/api/v1/agents', await token(), { name: 'CTO', visibility: 'team',
    role: 'Leads the team’s software projects: decides with people what to build and plans the work.' })
  await prisma.agent.update({ where: { id: agent.id }, data: { recruitKey: 'cto' } })
  const project = await post('/api/v1/tasks/projects', await token(), { name: 'Print portal', teamId: seed.home.id })
  const readiness = async () => call(`/api/v1/tasks/projects/${project.id}/quality-readiness`, { token: await token() })
  const { kickoff } = await readiness()
  console.log('OFFER ' + JSON.stringify(kickoff))
  if (!kickoff) throw new Error('Overview offers no interview for a new project')

  const { agentId, channelId } = kickoff
  if (kickoff.needsJoin) await post(`/api/v1/messaging/channels/${channelId}/join`, await token(), {})
  if (kickoff.needsBinding) await post(`/api/v1/agents/${agentId}/bindings`, await token(), { channelId })
  const { conversation } = await post(`/api/v1/agents/${agentId}/conversations`, await token(), { channelId,
    clientMessageId: `project-kickoff:${project.id}:${language}:${channelId}`, message: MESSAGES[language], title: 'Project interview' })
  const threadId = conversation.id
  const started = Date.now()
  const minutes = () => Math.round((Date.now() - started) / 6_000) / 10

  let cards = 0
  for (;;) {
    const next = await waitFor(`card ${cards + 1} or the end`, async () => {
      const card = await prisma.agentCard.findFirst({ where: { threadId, status: 'open' }, orderBy: { createdAt: 'desc' } })
      if (card) return { card }
      const runs = await prisma.run.findMany({ where: { threadId }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true } })
      return runs.length > 0 && !runs.some((run) => ACTIVE.includes(run.status)) && { runs }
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
  console.log('\nWORDS\n' + messages.map(({ content }) => '• ' + content.replace(/\s+/g, ' ').slice(0, 500)).join('\n'))
  const calls = await prisma.toolCall.findMany({ where: { run: { threadId } }, orderBy: { startedAt: 'asc' },
    select: { toolName: true, success: true } })
  console.log('\nTOOLS ' + calls.map(({ toolName, success }) => toolName + (success === false ? ' (refused)' : '')).join(', '))
  const pages = await prisma.knowledgePage.findMany({ where: { projectId: project.id, deletedAt: null },
    select: { id: true, title: true, privateToAgentId: true } })
  for (const page of pages) {
    const version = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id },
      orderBy: { versionNumber: 'desc' } })
    const body = version.body ?? ''
    console.log(`\nDOCUMENT ${page.title}${page.privateToAgentId ? ' (private to the agent)' : ''}, ${body.length} characters\n${body}`)
  }
  console.log('\nOVERVIEW NOW ' + JSON.stringify((await readiness()).kickoff))
} finally {
  await stack?.stop()
  await stub?.close()
  await prisma.$disconnect()
}
