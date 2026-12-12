// A team with enough in it that every list arrives as a list: placeholders
// are only tested honestly when the content replacing them has real height.
// An empty database shows empty states, and an empty state hides exactly the
// jump this suite exists to catch. Idempotent, so a local database is reused.
import { call, seedKnowledgeNavigation, seedMessageHistory, seedTeam } from '../navigation/lib/seed.mjs'

const AGENTS = ['Scout', 'Ledger Clerk', 'Release Captain', 'Support Triage', 'Copy Editor', 'Research Desk']
const PROJECTS = ['Website relaunch', 'Mobile app', 'Pricing review', 'Partner portal']
const TICKETS = [
  'Fix checkout redirect loop', 'Hero copy for launch', 'Migrate blog posts', 'Pricing page QA',
  'Cookie banner wording', 'Image compression pipeline', 'Footer links audit', 'Sitemap v3',
  'Accessibility pass on forms', 'Analytics events plan', 'Staging password rotation', 'Release notes draft',
]

const ensureNamed = async (token, path, names, create) => {
  const existing = await call(path, { token })
  const items = Array.isArray(existing) ? existing : existing?.items ?? []
  for (const name of names) {
    if (!items.some((item) => item.name === name)) await create(name)
  }
}

export const seedLoadingTeam = async (apiServer) => {
  const seed = await seedTeam(apiServer)
  const { token } = seed
  await ensureNamed(token, '/api/v1/agents', AGENTS, (name) => call('/api/v1/agents', {
    body: { name, systemPrompt: `${name} for the loading-stability suite.` },
    method: 'POST',
    token,
  }))
  await ensureNamed(token, '/api/v1/tasks/projects', PROJECTS, (name) => call('/api/v1/tasks/projects', {
    body: { name, teamId: seed.team.id },
    method: 'POST',
    token,
  }))
  const tasks = await call(`/api/v1/tasks?projectId=${seed.project.id}`, { token }).catch(() => [])
  const titles = new Set((Array.isArray(tasks) ? tasks : tasks?.items ?? []).map((task) => task.title))
  for (const title of TICKETS) {
    if (!titles.has(title)) {
      await call('/api/v1/tasks', { body: { projectId: seed.project.id, title }, method: 'POST', token })
    }
  }
  await seedKnowledgeNavigation(token, seed.project.id)
  await seedMessageHistory(token, seed.channels[0].defaultThreadId)
  return seed
}
