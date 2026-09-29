import { ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  classifySkillImportFiles,
  parseSkillFile,
  type AgentSkillsView,
  type SkillFollowingAgent,
  type SkillImportResult,
  type SkillRecord,
} from '@nessie/schemas'

import {
  ago, CURATED, IMPORT_SKILL_MD, ORG, OUTREACH, PA, PEOPLE, PETRA, PROJECT, ONDREJ, RELEASE_NOTES, SKILL_SEEDS,
  TEAM, VIEWERS, WRITER, type Viewer,
} from './fixture-data'

/**
 * The server side of the skills fixture: a stubbed ApiClient answering as the
 * API does — the directory with `viewerCanEdit` decided the way the service
 * decides it, create, import through the real parser, update, remove, the
 * references, an agent's switches with who may flip them — and what the
 * Access tab reads around them. Every write lands on `calls`; every read the
 * fixture does not know lands on `unknown`, so a component that starts
 * asking for something new is noticed rather than silently 404'd.
 */

const params = new URLSearchParams(location.search)
export const viewer = (params.get('viewer') ?? 'owner') as Viewer
const standing = VIEWERS[viewer]
const empty = params.get('state') === 'empty'

export type FixtureCall = { body?: unknown; method: string; path: string }
const calls: FixtureCall[] = []
const unknown: string[] = []

// ─── The session ────────────────────────────────────────────────────────────

export const installSession = () => {
  const me = {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
    context: { bootstrapMode: false, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
    session: { issuedAt: ago(60), sessionId: 'skills-e2e' },
    user: {
      displayName: standing.person.name, email: standing.person.email, id: standing.person.id,
      roleIds: [standing.orgRole], superAdmin: false,
    },
  }
  try {
    window.localStorage.clear()
    window.localStorage.setItem('nessie.admin.token', 'skills-e2e')
  } catch {
    // A fixture without storage still renders.
  }
  const passThrough = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (path === '/api/auth/me') return Response.json({ data: me })
    if (path === '/api/events/stream') {
      return new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'text/event-stream' } })
    }
    return passThrough(input, init)
  }
}

// ─── Agents and their switches ──────────────────────────────────────────────

type AgentSeed = {
  id: string; name: string; role: string; agentKind: 'personal_assistant' | 'shared'; systemManaged: boolean
  ownerUserId: string | null; visibility: 'private' | 'team'
}
const AGENTS: AgentSeed[] = [
  { agentKind: 'shared', id: WRITER, name: 'Writer', ownerUserId: null, role: 'Documentation', systemManaged: false, visibility: 'team' },
  { agentKind: 'shared', id: OUTREACH, name: 'Outreach', ownerUserId: ONDREJ.id, role: 'Sales outreach', systemManaged: false, visibility: 'team' },
  { agentKind: 'personal_assistant', id: PA, name: 'Personal Assistant', ownerUserId: null, role: 'Assistant', systemManaged: true, visibility: 'team' },
]
const agentById = (id: string): AgentSeed => {
  const found = AGENTS.find((agent) => agent.id === id)
  if (!found) throw new ApiClientError('Agent not found', 'AGENT_NOT_FOUND', 404)
  return found
}
const agentRecord = (agent: AgentSeed) => ({
  agentKind: agent.agentKind, browserEnabled: false, channelIds: [], id: agent.id, name: agent.name,
  organizationId: ORG, ownerUserId: agent.ownerUserId, role: agent.role, status: 'idle',
  systemManaged: agent.systemManaged, todosEnabled: false, toolPolicy: {}, visibility: agent.visibility,
})

/** Switch rows: `${agentId}:${skillId}` → who switched it on, and when. */
const switches = new Map<string, { actorId: string; at: string }>(empty ? [] : [
  [`${WRITER}:${RELEASE_NOTES}`, { actorId: PETRA.id, at: ago(60 * 24 * 2) }],
  [`${PA}:${CURATED}`, { actorId: PETRA.id, at: ago(60 * 24) }],
])

const isAdmin = standing.orgRole !== 'member'
const switchAuthority = (agent: AgentSeed): Pick<AgentSkillsView, 'switchAuthority' | 'viewerCanSwitch'> => {
  if (agent.systemManaged) {
    return agent.agentKind === 'personal_assistant'
      ? { switchAuthority: 'owners_and_admins', viewerCanSwitch: isAdmin }
      : { switchAuthority: 'nobody', viewerCanSwitch: false }
  }
  const canEdit = isAdmin || agent.ownerUserId === null || agent.ownerUserId === standing.person.id
  return { switchAuthority: 'editors', viewerCanSwitch: canEdit }
}

// ─── The directory ──────────────────────────────────────────────────────────

const skills = new Map<string, Omit<SkillRecord, 'enabledAgentCount' | 'viewerCanEdit'>>(
  empty ? [] : SKILL_SEEDS.map((skill) => [skill.id, { ...skill, references: [...skill.references] }]),
)
let serial = 0
const nextId = (): string => `71000000-0000-4000-8000-0000000009${String(++serial).padStart(2, '0')}`

const enabledAgentCount = (skillId: string): number =>
  [...switches.keys()].filter((key) => key.endsWith(`:${skillId}`)).length
type EditableSkill = { kind: string; archivedAt: string | null; createdBy: { actorType: string; actorId: string } }
const viewerCanEdit = (skill: EditableSkill) =>
  skill.kind === 'custom' && skill.archivedAt === null
  && (isAdmin || (skill.createdBy.actorType === 'user' && skill.createdBy.actorId === standing.person.id))
const record = (id: string): SkillRecord => {
  const skill = skills.get(id)
  if (!skill) throw new ApiClientError('Skill not found.', 'SKILL_NOT_FOUND', 404)
  return { ...skill, enabledAgentCount: enabledAgentCount(id), viewerCanEdit: viewerCanEdit(skill) }
}
const following = (skillId: string): SkillFollowingAgent[] => AGENTS
  .filter((agent) => switches.has(`${agent.id}:${skillId}`))
  .map((agent) => ({
    agentKind: agent.agentKind, enabledAt: switches.get(`${agent.id}:${skillId}`)!.at, id: agent.id, name: agent.name,
    systemManaged: agent.systemManaged, visibility: agent.visibility,
  }))
const agentSkills = (agentId: string): AgentSkillsView => {
  const agent = agentById(agentId)
  return {
    agentId,
    ...switchAuthority(agent),
    skills: [...skills.values()].filter((skill) => skill.archivedAt === null)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((skill) => {
        const on = switches.get(`${agentId}:${skill.id}`)
        return {
          description: skill.description, enabled: on !== undefined, enabledAt: on?.at ?? null,
          enabledBy: on ? { actorId: on.actorId, actorType: 'user' } : null, kind: skill.kind, name: skill.name,
          skillId: skill.id, slug: skill.slug,
        }
      }),
  }
}

const KNOWN_TOOLS = new Set(['rule_check', 'kb_page_read', 'ticket_read', 'message_history', 'web_search', 'send_message'])
const refuseIfReadOnly = (skill: ReturnType<typeof record>) => {
  if (skill.kind === 'curated') throw new ApiClientError('This skill is provided by Nessie and cannot be changed.', 'SKILL_READ_ONLY', 403)
  if (!skill.viewerCanEdit) {
    throw new ApiClientError('Only the person who created this skill, or an organisation owner or admin, can change it.', 'SKILL_EDIT_FORBIDDEN', 403)
  }
}

type CreateBody = {
  name: string; description: string; instructions: string; toolIds: string[]; rules: string[]; slug?: string
}
const create = (body: CreateBody) => {
  const slug = body.slug ?? body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if ([...skills.values()].some((skill) => skill.slug === slug)) {
    throw new ApiClientError(`A skill named “${slug}” already exists here.`, 'SKILL_SLUG_TAKEN', 409, { slug })
  }
  const id = nextId()
  skills.set(id, {
    archivedAt: null, artifactHash: 'e'.repeat(64), createdAt: new Date().toISOString(),
    createdBy: { actorId: standing.person.id, actorType: 'user' }, curatedSlug: null, description: body.description,
    id, instructions: body.instructions, kind: 'custom', name: body.name, organizationId: ORG, references: [],
    revision: 1, rules: body.rules, slug, toolIds: body.toolIds, updatedAt: new Date().toISOString(),
  })
  return id
}

// ─── The transport ──────────────────────────────────────────────────────────

type Schema = { safeParse: (input: unknown) => { success: true; data: unknown } | { success: false; error: unknown } }
const parsed = (value: unknown, schema?: Schema): unknown => {
  if (!schema) return value
  const result = schema.safeParse(value)
  if (!result.success) throw new Error(`fixture answer broke the contract: ${JSON.stringify(result.error)}`)
  return result.data
}
const notFound = () => new ApiClientError('Not in fixture', 'NOT_FOUND', 404)

const read = (rawPath: string): unknown => {
  const url = new URL(rawPath, window.location.origin)
  const path = url.pathname
  if (path === '/api/skills') {
    const source = url.searchParams.get('source') ?? 'all'
    return [...skills.keys()].map(record).filter((skill) => skill.archivedAt === null)
      .filter((skill) => source === 'all' || skill.kind === source).sort((a, b) => a.name.localeCompare(b.name))
  }
  const detail = path.match(/^\/api\/skills\/([^/]+)$/)
  if (detail) return { agents: following(detail[1]!), skill: record(detail[1]!) }
  const agentSkillsRead = path.match(/^\/api\/agents\/([^/]+)\/skills$/)
  if (agentSkillsRead) return agentSkills(agentSkillsRead[1]!)
  if (path === '/api/tools') {
    return [
      ['rule_check', 'Rule check', 'Check resources against rules.', 'checks'],
      ['kb_page_read', 'Read document', 'Read a Documents page.', 'knowledge'],
      ['ticket_read', 'Read ticket', 'Read a ticket.', 'projects'],
      ['message_history', 'Message history', 'Read older messages.', 'conversation'],
      ['web_search', 'Web search', 'Search the web.', 'web'],
      ['send_message', 'Send message', 'Post a message in a conversation.', 'conversation'],
    ].map(([id, label, description, category]) => ({
      builtin: true, category, description, enabled: true, heldByPersonalAssistant: true, id, label,
      personalAssistantOnly: false, projectDelegatedOnly: false, requiresExplicitGrant: false,
    }))
  }
  if (path === '/api/mcp/tools') return []
  if (path === '/api/mcp/tools/policy-targets') {
    return AGENTS.map((agent) => ({
      agentKind: agent.agentKind, id: agent.id, name: agent.name, role: agent.role, toolPolicy: {},
    }))
  }
  if (path === '/api/teams') return [{ id: TEAM, name: 'Docs' }]
  if (path === '/api/users') return PEOPLE.map((person) => ({ displayName: person.name, id: person.id }))
  if (path === '/api/agents') return AGENTS.filter((agent) => !agent.systemManaged).map(agentRecord)
  // An agent without a mailbox: the API's own 404, which the hook reads as "none".
  if (/^\/api\/agents\/[^/]+\/mailbox$/.test(path)) throw new ApiClientError('No mailbox', 'MAILBOX_NOT_FOUND', 404)
  const agentRead = path.match(/^\/api\/agents\/([^/]+)$/)
  if (agentRead) return agentRecord(agentById(agentRead[1]!))
  if (path === '/api/personal-assistant') return agentRecord(agentById(PA))
  if (path === '/api/agent-email/config') return { available: false, reason: 'Not set up here.' }
  if (path === '/api/integrations/products') return []
  if (path === '/api/integrations/products/deep-crm/agent-tools') {
    const agentId = url.searchParams.get('agentId') ?? ''
    return { agentId, agentKind: agentById(agentId).agentKind, teams: [], viewerCanEdit: true, viewerCanGrant: isAdmin }
  }
  unknown.push(path)
  throw notFound()
}

const write = async (method: string, path: string, body: unknown): Promise<unknown> => {
  calls.push({ body, method, path })
  if (method === 'POST' && path === '/api/skills') {
    return record(create(body as Parameters<typeof create>[0]))
  }
  if (method === 'POST' && path === '/api/skills/import') {
    const input = body as { files: { name: string; body: string }[]; slug?: string }
    const classified = classifySkillImportFiles(input.files)
    if (!classified.skillFile) throw new ApiClientError('The import needs a SKILL.md.', 'SKILL_FILE_MISSING', 400, undefined)
    const file = parseSkillFile(classified.skillFile.body)
    const unknownToolIds = file.toolIds.filter((toolId) => !KNOWN_TOOLS.has(toolId))
    const id = create({
      description: file.description, instructions: file.instructions, name: file.name, rules: file.rules,
      slug: input.slug ?? file.slug, toolIds: file.toolIds.filter((toolId) => KNOWN_TOOLS.has(toolId)),
    })
    skills.get(id)!.references = classified.references.map((reference) => ({
      bytes: reference.body.length, contentHash: 'f'.repeat(64), createdAt: new Date().toISOString(), id: nextId(),
      mimeType: reference.mimeType, name: reference.name,
    }))
    const result: SkillImportResult = { skill: record(id), skipped: classified.skipped, unknownToolIds }
    return result
  }
  const one = path.match(/^\/api\/skills\/([^/]+)$/)
  if (one && method === 'PUT') {
    const current = record(one[1]!)
    refuseIfReadOnly(current)
    const patch = body as Partial<Pick<SkillRecord, 'name' | 'description' | 'instructions' | 'toolIds' | 'rules'>>
    skills.set(one[1]!, {
      ...skills.get(one[1]!)!, ...patch, revision: current.revision + 1, updatedAt: new Date().toISOString(),
    })
    return record(one[1]!)
  }
  if (one && method === 'DELETE') {
    const current = record(one[1]!)
    refuseIfReadOnly(current)
    skills.set(one[1]!, { ...skills.get(one[1]!)!, archivedAt: new Date().toISOString() })
    return record(one[1]!)
  }
  const references = path.match(/^\/api\/skills\/([^/]+)\/references$/)
  if (references && method === 'POST') {
    const current = record(references[1]!)
    refuseIfReadOnly(current)
    const file = body as { name: string; body: string }
    if (/\.(py|sh|js|ts)$/i.test(file.name)) {
      throw new ApiClientError('A skill carries text, never a program.', 'SKILL_REFERENCE_SCRIPT', 400, undefined)
    }
    skills.get(references[1]!)!.references.push({
      bytes: file.body.length, contentHash: 'f'.repeat(64), createdAt: new Date().toISOString(), id: nextId(),
      mimeType: 'text/markdown', name: file.name,
    })
    return record(references[1]!)
  }
  const reference = path.match(/^\/api\/skills\/([^/]+)\/references\/([^/]+)$/)
  if (reference && method === 'DELETE') {
    const skill = skills.get(reference[1]!)!
    skill.references = skill.references.filter((entry) => entry.id !== reference[2])
    return record(reference[1]!)
  }
  const flip = path.match(/^\/api\/agents\/([^/]+)\/skills\/([^/]+)$/)
  if (flip && method === 'PUT') {
    const agent = agentById(flip[1]!)
    if (!switchAuthority(agent).viewerCanSwitch) {
      throw new ApiClientError('You cannot change this agent’s skills.', 'AGENT_SKILL_SWITCH_FORBIDDEN', 403)
    }
    const key = `${flip[1]}:${flip[2]}`
    if ((body as { enabled: boolean }).enabled) {
      switches.set(key, { actorId: standing.person.id, at: new Date().toISOString() })
    } else switches.delete(key)
    return agentSkills(flip[1]!)
  }
  unknown.push(`${method} ${path}`)
  throw notFound()
}

export const client = {
  delete: async (path: string) => write('DELETE', path, undefined),
  get: async (path: string, schema?: Schema) => parsed(read(path), schema),
  getPage: async (path: string, schema?: Schema) => ({ data: parsed(read(path), schema) }),
  patch: async (path: string, body?: unknown) => write('PATCH', path, body),
  post: async (path: string, body?: unknown) => write('POST', path, body),
  postPage: async (path: string, body?: unknown) => ({ data: await write('POST', path, body) }),
  put: async (path: string, body?: unknown) => write('PUT', path, body),
} as unknown as ApiClient

const hooks = { calls, unknown, importSkillMd: IMPORT_SKILL_MD }
;(window as unknown as { __skills: typeof hooks }).__skills = hooks
