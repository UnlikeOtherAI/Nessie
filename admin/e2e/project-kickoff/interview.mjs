// A new project, its lead agent with the published `grill-me` skill, and the
// button on Overview pressed the way its hook does (docs/standards/project-kickoff.md).
// Shared by the scripted journey (documents.mjs) and the real model (judgement.mjs).
import { API_URL } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { post, signIn } from '../nessie-support/stack.mjs'

const MESSAGES = {
  en: 'Grill me about this project. Ask me your questions on cards, a few at a time, then write the answers up as documents in this project.',
  cs: 'Vyzpovídej mě k tomuto projektu. Ptej se na kartách, vždy na pár věcí najednou, a odpovědi pak sepiš jako dokumenty v projektu.',
}
const ACTIVE = ['pending', 'running', 'waiting_approval', 'waiting_input']

/** The seeded draft, published as it stands. Its review is a different evaluation. */
export async function publishSkill(prisma, slug) {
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

/** `message` replaces what the button says, to start a conversation somewhere else in the interview. */
export async function startInterview(prisma, seed, { language = 'en', message = MESSAGES[language] } = {}) {
  // A local model answers slower than a session lasts, and signing in is rate limited: one sign-in serves five minutes.
  let session
  const token = async () => {
    if (!session || session.until < Date.now()) {
      session = { until: Date.now() + 5 * 60_000, value: await signIn(seed.petra, seed.home, seed.organizationId) }
    }
    return session.value
  }
  await publishSkill(prisma, 'grill-me')
  const agent = await post('/api/v1/agents', await token(), { name: 'CTO', visibility: 'team',
    role: 'Leads the team’s software projects: decides with people what to build and plans the work.' })
  await prisma.agent.update({ where: { id: agent.id }, data: { recruitKey: 'cto' } })
  const project = await post('/api/v1/tasks/projects', await token(), { name: 'Print portal', teamId: seed.home.id })
  const readKickoff = async () =>
    (await call(`/api/v1/tasks/projects/${project.id}/quality-readiness`, { token: await token() })).kickoff
  const kickoff = await readKickoff()
  console.log('OFFER ' + JSON.stringify(kickoff))
  if (!kickoff) throw new Error('Overview offers no interview for a new project')

  const { agentId, channelId } = kickoff
  if (kickoff.needsJoin) await post(`/api/v1/messaging/channels/${channelId}/join`, await token(), {})
  if (kickoff.needsBinding) await post(`/api/v1/agents/${agentId}/bindings`, await token(), { channelId })
  const { conversation } = await post(`/api/v1/agents/${agentId}/conversations`, await token(), { channelId,
    clientMessageId: `project-kickoff:${project.id}:${language}:${channelId}`, message, title: 'Project interview' })
  const threadId = conversation.id

  return {
    project, readKickoff, threadId, token,
    /** The thread's runs once none of them is still working, or null. */
    finishedRuns: async () => {
      const runs = await prisma.run.findMany({ where: { threadId }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true } })
      return runs.length > 0 && !runs.some((run) => ACTIVE.includes(run.status)) ? runs : null
    },
    toolCalls: () => prisma.toolCall.findMany({ where: { run: { threadId } }, orderBy: { startedAt: 'asc' },
      select: { inputSummary: true, outputPreview: true, success: true, toolName: true } }),
    /** Every document filed in the project, with the space it is in and its text. */
    documents: async () => {
      const pages = await prisma.knowledgePage.findMany({ where: { projectId: project.id, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, title: true, space: { select: { ownerAgentId: true, visibility: true } } } })
      return Promise.all(pages.map(async (page) => {
        const version = await prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id },
          orderBy: { versionNumber: 'desc' }, select: { attachmentId: true, body: true, id: true } })
        if (!version.attachmentId) return { ...page, body: version.body ?? '' }
        const file = await fetch(`${API_URL}/api/v1/knowledge/pages/${page.id}/versions/${version.id}/download`,
          { headers: { authorization: `Bearer ${await token()}` } })
        if (!file.ok) throw new Error(`${page.title} cannot be downloaded: ${file.status} ${await file.text()}`)
        return { ...page, body: await file.text() }
      }))
    },
  }
}
