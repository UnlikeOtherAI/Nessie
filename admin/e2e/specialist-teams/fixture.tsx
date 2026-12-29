import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentSpecialistGraph, AgentSpecialistNode, OutcomeJobRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AgentSubAgentsTab } from '../../src/components/features/agents/page/AgentSubAgentsTab'
import { MessageMarkdown } from '../../src/components/shared/MessageMarkdown'
import { SpecialistTeamMessage } from '../../src/components/features/channels/SpecialistTeamMessage'
import { AgentCardMessage } from '../../src/components/features/channels/AgentCardMessage'
import { OutcomeJobMessage } from '../../src/components/features/channels/OutcomeJobMessage'
import { operatingCard, respondToOperatingCard } from './operating-proposal'
import { ModelProfilesScreen } from '../../src/components/features/inference-models/home/ModelProfilesScreen'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { createAdminQueryClient } from '../../src/providers/QueryProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const node = (n: number, name: string, role: string): AgentSpecialistNode => ({
  agentId: id(n), name, role, model: n === 2 ? 'economical-research-model' : 'planning-model',
  provider: 'configured-provider', status: 'idle', canEdit: true,
})
const nodes = [
  node(1, 'CTO', 'plan, coordinate, verify'),
  node(2, 'Documentation researcher', 'architecture and implementation evidence'),
  node(3, 'Project manager', 'structure work and dependencies'),
  node(4, 'Reviewer', 'check the proposed plan'),
]
const edge = (n: number, from: number, to: number, purpose: string) => ({
  id: id(n), coordinatorAgentId: id(from), specialistAgentId: id(to), purpose,
  enabled: true, canEdit: true, canRemove: true,
})
let current: AgentSpecialistGraph = {
  rootAgentId: id(1), revision: id(10), nodes,
  edges: [edge(21, 1, 2, 'Find documentation and return cited evidence.'),
    edge(22, 1, 3, 'Plan dependencies after the researcher returns.'),
    edge(23, 3, 4, 'Review the proposed plan.'), edge(24, 2, 4, 'Review source accuracy.')],
  canEdit: true, truncated: false, jobs: [{ rootRunId: id(50), createdAt: '2026-09-28T09:00:00.000Z', status: 'running' }],
  assignments: [],
}
const snapshot = structuredClone(current)
// An agent nobody has given a sub-agent yet: the first-time state.
let lone: AgentSpecialistGraph = {
  rootAgentId: id(100), revision: id(110), nodes: [node(100, 'Marketing lead', 'plans campaigns')], edges: [],
  canEdit: true, truncated: false, jobs: [], assignments: [],
}
const RESEARCHER_PURPOSE = 'Looks things up on the public web. It takes one specific question, with what is '
  + 'already known, and returns a short answer, the facts with the pages they came from, what it could not '
  + 'find, and whether looking further is worthwhile.'
/** The ready-made researcher as the server makes it: on a level, never a named model. */
const researcher = (n: number): AgentSpecialistNode => ({
  agentId: id(n), name: 'Researcher', role: 'web research',
  model: null, provider: null, modelTier: 'low', status: 'idle', canEdit: true,
})
const addedResearcher = (graph: AgentSpecialistGraph) =>
  graph.nodes.find((entry) => entry.name === 'Researcher')?.agentId ?? null
const candidate = node(5, 'Accessibility specialist with an exceptionally long but readable name', 'review usability')
let revoked = false
const at = '2026-09-28T09:00:00.000Z'
const outcomeJob: OutcomeJobRecord = {
  id: id(91), organizationId: id(92), requesterUserId: id(93), originThreadId: id(94),
  rootRunId: id(90), leadAgentId: id(1), title: 'Prepare an evidence brief',
  outcome: 'An editable report with cited findings.', status: 'needs_access',
  setup: { id: id(71), revision: 1, status: 'approved', approvedByUserId: id(93),
    approvedAt: at, createdAt: at,
    proposal: { scope: { resourceRefs: [], allowedActions: ['Read documents'], audience: { kind: 'private' } },
      budget: { currency: 'USD', maxTokens: 100000 },
      proposedAgents: [], deliverables: ['Editable report'],
      members: [{ coordinatorAgentId: id(1), specialistAgentId: id(2), purpose: 'Find evidence', lifetime: 'borrowed',
        routingProfileId: id(70), routingProfileRevisionId: id(72) }] } },
  accessBlocks: [
    { id: id(80), agentId: id(2), operation: 'Read evidence', resourceRef: 'Knowledge space',
      resourceKind: 'connector_tool', resourceId: 'knowledge-space', status: 'waiting',
      setupHref: '/settings/connections', createdAt: at },
    { id: id(81), agentId: id(2), operation: 'Old blocker', resourceRef: 'Resolved source',
      resourceKind: 'connector_tool', resourceId: 'old-source', status: 'resolved',
      createdAt: at, resolvedAt: at },
  ],
  artifacts: [{ id: id(82), kind: 'document', resourceId: id(83), href: '/knowledge/document',
    summary: 'Evidence brief', verifiedAt: at, createdAt: at }],
  profileDetails: [{ profileId: id(70), revisionId: id(72), label: 'Quick discovery', guidance: 'Inspect and cite.',
    intendedUses: 'Research', limitations: 'No image input', provider: 'configured-provider', model: 'economical-model' }],
  teamHref: `/admin/agents/${id(1)}?tab=sub-agents&job=${id(90)}`,
  canFinish: false, canSaveTeam: false, canStop: true, createdAt: at, updatedAt: at,
}
const actionCase = new URLSearchParams(location.search).get('actions') === 'held'
const goalCase = new URLSearchParams(location.search).get('goal')
const jobTrace = { posts: [] as string[], detailReads: 0 }
let refuseResume: (() => void) | undefined
if (actionCase) {
  outcomeJob.canFinish = true
  outcomeJob.canSaveTeam = true
  const first = outcomeJob.accessBlocks[0]!
  outcomeJob.accessBlocks.push({ ...first, id: id(79), operation: 'Read archive' })
}
// Pause suspends the goal without changing the owning job's status.
if (goalCase === 'paused' || goalCase === 'revision') {
  outcomeJob.status = 'working'
  outcomeJob.accessBlocks = []
  outcomeJob.canSaveTeam = goalCase === 'revision'
  outcomeJob.goal = {
    owner: { kind: 'outcome_job', id: outcomeJob.id }, revision: 1, state: 'paused',
    objective: outcomeJob.outcome, criteria: [{ id: 'brief', requirement: 'Cite the evidence', required: true }],
    blocker: null, canPause: false, canResume: true, canStop: true,
  }
}
const project = (value: AgentSpecialistGraph) => !revoked ? value : {
  ...value, nodes: value.nodes.filter((entry) => entry.agentId !== id(2)),
  edges: value.edges.filter((entry) => entry.specialistAgentId !== id(2) && entry.coordinatorAgentId !== id(2)),
}
const client = {
  getPage: async (path: string) => {
    if (path.startsWith('/api/v1/inference/model-catalog')) return {
      data: [{ provider: 'configured-provider', model: 'economical-model',
        providerDisplayName: 'Configured provider', displayName: 'Economical model', enabled: true,
        hasLocalDecision: true, agentCount: 0 }], meta: { total: 1, hasMore: false },
    }
    return { data: [], meta: { total: 0, hasMore: false } }
  },
  get: async (path: string) => {
    if (path === '/api/v1/inference/routing-profiles') return []
    if (path === `/api/v1/agents/outcome-jobs/${id(91)}`) {
      jobTrace.detailReads += 1
      return structuredClone(outcomeJob)
    }
    if (path === `/api/v1/agents/outcome-jobs/${id(91)}/graph`) return project({ ...current,
      rootRunId: id(90), canEdit: false,
      nodes: current.nodes.map((agent) => ({ ...agent, canEdit: false })),
      edges: current.edges.map((relation) => ({ ...relation, canEdit: false, canRemove: false })),
      jobs: [{ rootRunId: id(90), createdAt: at, status: outcomeJob.status }],
    })
    if (path === `/api/v1/agents/outcome-jobs?rootRunId=${id(90)}`) return [structuredClone(outcomeJob)]
    if (path === `/api/v1/agents/threads/${id(94)}/conversation`) return { id: id(94), channel: { id: id(95) } }
    if (path.startsWith('/api/v1/agents/agent-cards/')) return structuredClone(operatingCard)
    if (path.endsWith('/tools')) {
      document.getElementById('last-tool-path')!.textContent = path
      return []
    }
    if (path.endsWith('/candidates')) return { agents: [...nodes.slice(1), candidate] }
    if (path.endsWith('/templates')) return { canAdd: true, templates: [{
      key: 'researcher', addedAgentId: addedResearcher(path.includes(id(100)) ? lone : current),
      // The definition that ships: one agent, in the app's own translated words.
      agentCount: 1, appCopy: true, name: 'Researcher', summary: 'Looks things up on the web.',
    }] }
    if (path.includes(`/agents/${id(100)}/specialists`)) return structuredClone(lone)
    if (path.includes('revision=')) return project(snapshot)
    if (path.includes('rootRunId=')) return project({
      ...current, rootRunId: id(50),
      nodes: [...current.nodes,
        { ...node(6, 'Architecture documents', 'find system boundaries'), temporary: true, runId: id(51) },
        { ...node(7, 'Existing implementation', 'trace code'), temporary: true, runId: id(52) }],
      edges: [...current.edges, { ...edge(25, 2, 6, 'Read architecture'), temporary: true },
        { ...edge(26, 2, 7, 'Inspect implementation'), temporary: true }],
      assignments: [
        { invocationId: id(61), agentId: id(6), coordinatorAgentId: id(2), runId: id(51), status: 'completed' },
        { invocationId: id(62), agentId: id(7), coordinatorAgentId: id(2), runId: id(52), status: 'failed' },
        { invocationId: id(63), agentId: id(2), coordinatorAgentId: id(1), runId: id(53), status: 'completed' },
        { invocationId: id(64), agentId: id(2), coordinatorAgentId: id(1), runId: id(54), status: 'awaiting_input' },
        { invocationId: id(66), agentId: id(1), coordinatorAgentId: id(1), runId: id(55), status: 'completed',
          worker: { executionIdentity: 'same_principal', task: 'Vyplň schválený formulář a vrať přesné hodnoty.',
            resultState: 'partial' } },
        { invocationId: id(67), agentId: id(1), coordinatorAgentId: id(1), runId: id(56), status: 'awaiting_input',
          worker: { executionIdentity: 'same_principal', task: 'Continue the same permitted session after discovery expands.',
            resultState: 'needs_capability' } },
        { invocationId: id(65), agentId: id(4), coordinatorAgentId: id(3), runId: null, status: 'queued' },
      ],
    })
    return project(current)
  },
  post: async (path: string, body: { actionKey: string; action?: string; revision?: number }) => {
    if (path === `/api/v1/tasks/goals/outcome_job/${outcomeJob.id}` && outcomeJob.goal) {
      const goal = outcomeJob.goal
      jobTrace.posts.push(`goal/${body.action}/${body.revision}`)
      if (goalCase === 'revision' && jobTrace.posts.length === 1) {
        await new Promise<void>(resolve => { refuseResume = resolve })
        refuseResume = undefined
        outcomeJob.goal = { ...goal, revision: 2, objective: 'Compare the two sources.', state: 'active',
          canPause: true, canResume: false }
        throw new Error('Goal revision changed')
      }
      if (body.revision !== goal.revision) throw new Error('Unexpected stale revision')
      const paused = body.action === 'pause'
      const stopped = body.action === 'stop'
      outcomeJob.goal = { ...goal, state: stopped ? 'cancelled' : paused ? 'paused' : 'active',
        canPause: !paused && !stopped, canResume: paused, canStop: !stopped }
      if (stopped) outcomeJob.status = 'stopped'
      return structuredClone(outcomeJob.goal)
    }
    const hired = /\/agents\/([^/]+)\/specialists\/templates\/researcher$/u.exec(path)
    if (hired) {
      const forLone = hired[1] === id(100)
      const added = researcher(forLone ? 101 : 8)
      const relation = edge(forLone ? 121 : 28, forLone ? 100 : 1, forLone ? 101 : 8, RESEARCHER_PURPOSE)
      const grown = (graph: AgentSpecialistGraph, revision: string): AgentSpecialistGraph => ({
        ...graph, revision, nodes: [...graph.nodes, added], edges: [...graph.edges, relation],
      })
      if (forLone) lone = grown(lone, id(111))
      else current = grown(current, id(12))
      return { agentId: added.agentId, name: added.name, created: true, graph: forLone ? lone : project(current) }
    }
    const jobPath = `/api/v1/agents/outcome-jobs/${id(91)}/`
    if (path.startsWith(jobPath)) {
      const action = path.slice(jobPath.length)
      jobTrace.posts.push(action)
      if (actionCase && action.endsWith('/resume') && jobTrace.posts.length === 1) {
        await new Promise<void>(resolve => { refuseResume = resolve })
        refuseResume = undefined
        throw new Error('Access is still needed.')
      }
      const access = outcomeJob.accessBlocks.find(block => action === `access/${block.id}/resume`)
      if (access) {
        access.status = 'resolved'
        if (outcomeJob.accessBlocks.every(block => block.status === 'resolved')) outcomeJob.status = 'working'
      } else if (action === 'save-team') {
        outcomeJob.canSaveTeam = false
      } else if (action === 'stop' || action === 'finish') {
        outcomeJob.status = action === 'stop' ? 'stopped' : 'completed'
        outcomeJob.canStop = false
        outcomeJob.canFinish = false
      } else throw new Error('Unexpected job action')
      return structuredClone(outcomeJob)
    }
    if (path.startsWith('/api/v1/agents/agent-cards/')) {
      document.getElementById('card-responses')!.textContent = '1'
      return respondToOperatingCard(body.actionKey)
    }
    current.jobs[0]!.status = 'cancelled'
    return { status: 'cancel_requested' }
  },
  put: async (path: string, body: { purpose: string; enabled: boolean }) => {
    const match = /\/agents\/([^/]+)\/specialists\/([^/?]+)/u.exec(path)!
    const existing = current.edges.find((entry) =>
      entry.coordinatorAgentId === match[1] && entry.specialistAgentId === match[2])
    if (existing) Object.assign(existing, body)
    else {
      current = { ...current, nodes: [...current.nodes, candidate],
        edges: [...current.edges, { ...edge(27, 1, 5, body.purpose), enabled: body.enabled }] }
    }
    current.revision = id(11)
    return project(current)
  },
  delete: async (path: string) => {
    const match = /\/agents\/([^/]+)\/specialists\/([^/?]+)/u.exec(path)!
    current = { ...current, edges: current.edges.filter((entry) =>
      entry.coordinatorAgentId !== match[1] || entry.specialistAgentId !== match[2]) }
    current.nodes = current.nodes.filter((entry) => entry.agentId === current.rootAgentId
      || current.edges.some((relation) => relation.coordinatorAgentId === entry.agentId
        || relation.specialistAgentId === entry.agentId))
    return project(current)
  },
} as unknown as ApiClient
const queryClient = actionCase || goalCase === 'revision' ? createAdminQueryClient() : new QueryClient()
queryClient.setDefaultOptions({ queries: { retry: false } })
Object.assign(window, { __specialistFixture: { snapshot: () => structuredClone(current), jobTrace } })
const initialSource = 'flowchart TD\nCTO[CTO: plan, coordinate, verify] --> Research[Documentation researcher]\n'
  + 'CTO --> PM[Project manager]\nPM --> Review[Reviewer]\nResearch --> Review'
const Fixture = () => {
  const [source, setSource] = useState(initialSource)
  const [streaming, setStreaming] = useState(false)
  const location = useLocation()
  return <main className="min-h-screen bg-[var(--main)] p-4 text-[var(--tx)]">
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => { document.documentElement.dataset.theme = 'blckwhte' }}>Light</button>
      <button type="button" onClick={() => { document.documentElement.dataset.theme = 'nebula' }}>Dark</button>
      <button type="button" onClick={() => { setStreaming(true); setSource(`${initialSource}\nReview -->`) }}>
        Stream partial
      </button>
      <button type="button" onClick={() => { setStreaming(false); setSource('flowchart TD\nA[x]\nclick A "javascript:alert(1)"') }}>Invalid</button>
      <button type="button" onClick={() => { revoked = true; void queryClient.invalidateQueries() }}>Revoke researcher</button>
      {(actionCase || goalCase === 'revision') &&
        <button type="button" onClick={() => refuseResume?.()}>Refuse held request</button>}
      <select aria-label="Language" defaultValue="en-GB" onChange={(event) => void i18n.changeLanguage(event.target.value)}>
        {['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'].map((language) => <option key={language}>{language}</option>)}
      </select>
    </div>
    <output data-testid="location">{location.pathname}{location.search}</output>
    <output id="last-tool-path" data-testid="last-tool-path" hidden />
    <output id="card-responses" data-testid="card-responses" hidden>0</output>
    <section data-testid="operating-proposal" className="my-6 min-w-0 max-w-xl">
      <AgentCardMessage metadata={{ agentCard: { schemaVersion: 1, cardId: operatingCard.cardId } }} />
    </section>
    <section data-testid="proposed-chat" className="my-6 min-w-0">
      <MessageMarkdown renderInlineText={(text) => text} streaming={streaming}>{`\`\`\`mermaid\n${source}\n\`\`\``}</MessageMarkdown>
    </section>
    <section data-testid="saved-chat" className="my-6 min-w-0">
      <SpecialistTeamMessage metadata={{
        specialistTeamRef: { schemaVersion: 1, rootAgentId: id(1), revision: id(10) },
      }} />
    </section>
    <section data-testid="outcome-chat" className="my-6 min-w-0 max-w-xl">
      <OutcomeJobMessage metadata={{ outcomeJobId: id(91) }} />
    </section>
    <section data-testid="curated-profiles" className="my-6 min-w-0">
      {/* Model profiles as AI models opens them, over the stub's one switched-on model. */}
      <ModelProfilesScreen
        initialHelpOpen={false}
        models={[{ displayName: 'Economical model', model: 'economical-model', provider: 'configured-provider',
          providerDisplayName: 'Configured provider' }]}
        onBack={() => undefined}
        onSave={() => Promise.resolve(true)}
        profiles={[]}
      />
    </section>
    <section data-testid="sub-agents-tab" className="min-w-0">
      <AgentSubAgentsTab agentId={id(1)} />
    </section>
    <section data-testid="sub-agents-first-time" className="mt-10 min-w-0">
      <AgentSubAgentsTab agentId={id(100)} />
    </section>
  </main>
}

void initializeLocalization().then(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><AuthSessionProvider><ApiClientProvider client={client}>
    <MemoryRouter initialEntries={[`/admin/agents/${id(1)}?tab=sub-agents`]}>
      <ToastProvider><Fixture /></ToastProvider>
    </MemoryRouter>
  </ApiClientProvider></AuthSessionProvider></QueryClientProvider>,
))
