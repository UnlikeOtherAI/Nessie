import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useState } from 'react'
import { initializeLocalization } from '../../src/i18n/i18n'

import { ChannelHeader } from '../../src/components/features/channels/ChannelHeader'
import { SidebarMenu, nothingFolds } from '../../src/components/shared/sidebar-menu'
import { channelsMenuRows } from '../../src/layouts/admin-shell/channels-menu/rows'
import { useFixtureMenuInput } from './fixture-menu'
import type { AgentRecord } from '../../src/lib/api-client'
import { AgentAvailability } from '../../src/components/shared/AgentAvailability'
import { AgentModelField } from '../../src/components/features/agents/designer/AgentModelField'
import { LocalInferenceEnablement } from '../../src/components/features/local-inference/LocalInferenceEnablement'
import { LocalInferenceHostStatus } from '../../src/components/features/local-inference/LocalInferenceHostStatus'
import { LocalOllamaSection } from '../../src/components/features/local-inference/LocalOllamaSection'
import { PersonalChatgptSection } from '../../src/components/features/local-inference/PersonalChatgptSection'
import { AgentPersonalPlanUsage } from '../../src/components/features/local-inference/AgentPersonalPlanUsage'
import { AgentModelChip } from '../../src/components/features/model-tiers/AgentModelChip'
import { MessageMarkdown } from '../../src/components/shared/MessageMarkdown'
import type { ChannelRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { usePrepareLocalInferenceBinding, type LocalInferenceHost } from '../../src/facades/local-inference/hooks'
import type { AgentModelOption } from '../../src/lib/api-client'
import '../../src/styles.css'

const HOST_DESKTOP = '00000000-0000-4000-8000-0000000000d1'
const HOST_EXECUTOR = '00000000-0000-4000-8000-0000000000e1'
const HOST_UNKNOWN = '00000000-0000-4000-8000-0000000000f1'
const HOST_CHATGPT = '00000000-0000-4000-8000-0000000000f2'
const AGENT_ONLINE = '00000000-0000-4000-8000-0000000000a1'
const AGENT_OFFLINE = '00000000-0000-4000-8000-0000000000a2'
const AGENT_UNKNOWN = '00000000-0000-4000-8000-0000000000a3'
const AGENT_BUILTIN = '00000000-0000-4000-8000-0000000000a4'
const DESIGNER = '00000000-0000-4000-8000-0000000000a5'
const CLOUD_BUILTIN = '00000000-0000-4000-8000-0000000000a6'

type Host = LocalInferenceHost

const hosts: Host[] = [
  {
    role: 'local_weights', displayLabel: 'Desktop computer', personalProfileId: null, personalTeamId: null,
    availability: 'online', executorId: null, id: HOST_DESKTOP,
    lastSeenAt: '2026-09-20T09:00:00.000Z',
    models: [{ manifestDigest: 'a'.repeat(64), name: 'qwen3:8b' }],
    paused: false, status: 'active', transport: 'desktop',
  },
  {
    role: 'local_weights', displayLabel: 'Paired computer', personalProfileId: null, personalTeamId: null,
    availability: 'offline', executorId: 'executor-ollama', id: HOST_EXECUTOR,
    lastSeenAt: '2026-09-20T08:00:00.000Z',
    models: [{ manifestDigest: 'b'.repeat(64), name: 'gemma4:12b' }],
    paused: false, status: 'active', transport: 'executor',
  },
  {
    role: 'local_weights', displayLabel: 'Unknown computer', personalProfileId: null, personalTeamId: null,
    availability: 'unknown', executorId: 'executor-unknown', id: HOST_UNKNOWN,
    lastSeenAt: null, models: [], paused: false, status: 'active', transport: 'executor',
    resource: { resourceId: '00000000-0000-4000-8000-0000000000e9', capacity: 2, controlRevision: 1, paused: false,
      healthReason: null },
  },
  {
    role: 'chatgpt', displayLabel: 'Study computer', personalProfileId: '11111111-1111-4111-8111-111111111111',
    personalTeamId: 'team-design', availability: 'online', executorId: 'executor-chatgpt', id: HOST_CHATGPT,
    lastSeenAt: new Date().toISOString(), models: [{ name: 'chatgpt:opaque-profile:gpt-6.1-sol',
      manifestDigest: 'd'.repeat(64) }], paused: false, status: 'active', transport: 'executor',
  },
]

const localOption: AgentModelOption = {
  description: 'Runs on your Nessie Computer.',
  localRuntime: 'nessie_computer',
  displayName: 'Gemma 4 12B',
  localInferenceHostId: HOST_EXECUTOR,
  localManifestDigest: 'b'.repeat(64),
  model: 'gemma4:12b',
  provider: 'local/ollama',
  providerDisplayName: 'Local Ollama',
  source: 'local',
  contextWindowTokens: 131_072,
  localContextSource: 'reported',
}

/** A model whose computer's provider reports no context window: its owner enters it. */
const unknownContextOption: AgentModelOption = {
  ...localOption,
  displayName: 'Mystery 7B',
  localManifestDigest: 'e'.repeat(64),
  model: 'mystery:7b',
  contextWindowTokens: undefined,
  localContextSource: undefined,
}

// The bounded Strata journey supplies the real API mapper's output over a mocked boundary.
const strataPicker = new URLSearchParams(window.location.search).has('strata-picker')
const openAiOption: AgentModelOption = strataPicker ? await fetch('/__strata-model-option').then(response =>
  response.json() as Promise<AgentModelOption>) : {
  ...localOption,
  displayName: 'Qwen Flash-Next IQ3_S',
  localManifestDigest: 'c'.repeat(64),
  model: 'qwen3.8-flash-next-gsq-rco-iq3_s',
  providerDisplayName: 'OpenAI API',
}

const personalOption: AgentModelOption = {
  displayName: 'GPT-6.1 Sol', providerDisplayName: 'ChatGPT', source: 'personal_plan',
  model: 'chatgpt:opaque-profile:gpt-6.1-sol', provider: 'executor/chatgpt',
  localInferenceHostId: HOST_CHATGPT, localManifestDigest: 'd'.repeat(64),
  inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId: '11111111-1111-4111-8111-111111111111', accountGeneration: 1, consentRevision: 1 },
}

let teamEnabled = false
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
type AvailabilityMode = 'online' | 'offline' | 'unknown' | 'expired' | 'short-lived' | 'unavailable' | 'reselect'
  | 'shared' | 'not-shared' | 'busy'
let availabilityMode: AvailabilityMode = 'online'
const calls: Array<{ body?: unknown; method: string; path: string }> = []

const availability = (agentId: string) => ({
  availability: agentId === AGENT_ONLINE || agentId === AGENT_BUILTIN
    ? ['expired', 'short-lived', 'unavailable', 'shared', 'busy'].includes(availabilityMode) ? 'online'
      : availabilityMode === 'reselect' || availabilityMode === 'not-shared' ? 'offline' : availabilityMode
    : agentId === AGENT_OFFLINE ? 'offline' : 'unknown',
  // A saved choice whose original proof was refused is chosen again, not shown as unknown.
  reason: (agentId === AGENT_ONLINE || agentId === AGENT_BUILTIN) && availabilityMode === 'reselect'
    ? 'needs_reauthorization'
    : agentId === AGENT_ONLINE && availabilityMode === 'not-shared' ? 'not_shared'
    : agentId === AGENT_ONLINE && availabilityMode === 'busy' ? 'busy'
    : agentId === AGENT_ONLINE ? 'ready' : agentId === AGENT_OFFLINE ? 'host_offline' : 'authority_unavailable',
  revision: 1,
  // A teammate's view of a team agent on its owner's computer shared with the team.
  ...(agentId === AGENT_ONLINE && (availabilityMode === 'shared' || availabilityMode === 'busy') ? { inference: {
    provider: 'local/ollama', source: { kind: 'local_weights' }, hostId: HOST_EXECUTOR, executorId: 'executor-ollama',
    computerLabel: 'Maxis', modelName: localOption.model, sharedWithTeam: true,
  } } : {}),
  ...(agentId === AGENT_BUILTIN ? { inference: {
    provider: 'executor/chatgpt', source: personalOption.inferenceSource, hostId: HOST_CHATGPT,
    executorId: 'executor-chatgpt', computerLabel: 'Study computer', modelName: personalOption.model,
  } } : {}),
  serverTime: new Date().toISOString(),
  validUntil: new Date(Date.now() + (availabilityMode === 'expired' ? -1000
    : availabilityMode === 'short-lived' ? 750 : 60_000)).toISOString(),
})

const manualContext = new URLSearchParams(location.search).get('context') === 'manual'
const otherComputer = {
  ...unknownContextOption, displayName: 'Studio 7B', localInferenceHostId: HOST_DESKTOP,
}
let answerContext: ((accepted: boolean) => void) | undefined

const client = {
  delete: async (path: string) => { calls.push({ method: 'DELETE', path }) },
  get: async (path: string) => {
    calls.push({ method: 'GET', path })
    if (path === '/api/v1/inference/local/hosts') return {
      hosts: hosts.map(host => ({ ...host, models: [...host.models] })),
    }
    if (path.startsWith('/api/v1/inference/tiers')) return { referenceCredits: null, residency: 'global', tiers: [] }
    if (path === '/api/v1/executors') return []
    if (path.includes('/model-funding')) return { current: personalOption,
      currentLocalBindingId: 'binding-chatgpt', options: [], canRevoke: true, version: null }
    if (path.includes('/availability')) {
      if (availabilityMode === 'unavailable') throw new Error('Fixture authority unavailable')
      return availability(path.split('/')[4] ?? '')
    }
    if (path.startsWith('/api/v1/workflows/settings/scoped?')) {
      const params = new URLSearchParams(path.split('?')[1])
      const scope = params.get('scope')
      const setting = scope === 'team'
        ? { canEdit: true, key: 'inference.localAgents.enabled', lockedAtScope: null, lockedHere: false, setAtScope: 'team', value: teamEnabled }
        : { canEdit: false, key: 'inference.localAgents.enabled', lockedAtScope: 'team', lockedHere: false, setAtScope: 'team', value: true }
      return { settings: [setting] }
    }
    throw new Error(`Unexpected GET ${path}`)
  },
  patch: async (path: string, body: unknown) => { calls.push({ body, method: 'PATCH', path }) },
  post: async (path: string, body: unknown) => {
    calls.push({ body, method: 'POST', path })
    if (path.endsWith('/local-inference/prepare')) {
      const model = body && typeof body === 'object' && 'modelName' in body ? body.modelName : null
      return { bindingId: model === personalOption.model ? 'binding-chatgpt'
        : model === openAiOption.model ? 'binding-openai' : 'binding-exact' }
    }
    const host = hosts.find((candidate) => path.includes(candidate.id))
    if (host?.resource && path.endsWith('/capacity')) {
      host.resource.capacity = (body as { capacity: number }).capacity
      return undefined
    }
    if (host && /\/(pause|resume|revoke)$/.test(path)) {
      if (path.endsWith('/pause')) host.paused = true
      if (path.endsWith('/resume')) host.paused = false
      if (path.endsWith('/revoke')) host.status = 'revoked'
      return undefined
    }
    throw new Error(`Unexpected POST ${path}`)
  },
  put: async (path: string, body: unknown) => {
    calls.push({ body, method: 'PUT', path })
    if (path.endsWith('/model-context')) {
      if (manualContext) {
        const accepted = await new Promise<boolean>(resolve => { answerContext = resolve })
        answerContext = undefined
        if (!accepted) throw new Error('Fixture context refused')
      }
      return { ok: true }
    }
    if (path.endsWith('/inference.localAgents.enabled') && body && typeof body === 'object' && 'value' in body) {
      teamEnabled = (body as { value: unknown }).value === true
    }
    return { settings: [] }
  },
} as unknown as ApiClient

declare global {
  interface Window { localOllamaFixtureCalls: typeof calls }
}
window.localOllamaFixtureCalls = calls

/** The Model section and its Save: Save prepares the binding for the chosen model, then pins it. */
const Designer = () => {
  const [savedBinding, setSavedBinding] = useState<string | null>(null)
  const [selected, setSelected] = useState<AgentModelOption>(localOption)
  const [needsReselect, setNeedsReselect] = useState(false)
  const prepare = usePrepareLocalInferenceBinding()
  const save = async (option = selected) => {
    const prepared = await prepare.mutateAsync({
      agentId: 'agent-exact', hostId: option.localInferenceHostId ?? '',
      manifestDigest: option.localManifestDigest ?? '', modelName: option.model,
    })
    await client.patch('/api/v1/agents/agent-exact', { localInferenceBindingId: prepared.bindingId })
    setSavedBinding(prepared.bindingId)
  }
  return (
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4" data-testid="designer">
      <h2 className="text-lg font-semibold">Agent Designer · Model</h2>
      <AgentModelField
        agentId="agent-exact"
        disabled={false}
        error={undefined}
        loading={false}
        model={selected.model}
        needsReselect={needsReselect}
        onSelect={(option) => {
          setSavedBinding(null)
          setSelected(option)
          // Choosing the stored model again is itself the Save that prepares a new binding.
          if (needsReselect) {
            setNeedsReselect(false)
            void save(option)
          }
        }}
        options={strataPicker ? [openAiOption] : manualContext ? [localOption, unknownContextOption, otherComputer]
          : [localOption, openAiOption, unknownContextOption, personalOption]}
        provider={selected.provider}
        selected={selected}
        streaming={false}
        teamAgent
      />
      {manualContext ? <>
        <button onClick={() => answerContext?.(false)} type="button">Refuse context save</button>
        <button onClick={() => answerContext?.(true)} type="button">Finish context save</button>
      </> : null}
      <button className="admin-button admin-button-primary w-fit" onClick={() => void save()} type="button">
        Save agent
      </button>
      <button className="admin-button admin-button-secondary w-fit" onClick={() => setNeedsReselect(true)} type="button">
        End the saving sign-in
      </button>
      <button className="admin-button admin-button-secondary w-fit" type="button" onClick={() => {
        hosts[1]!.sharedWithTeam = true
        void queryClient.invalidateQueries()
      }}>
        Share the computer with the team
      </button>
      {savedBinding ? <p>Saved on {savedBinding}</p> : null}
    </section>
  )
}

const Presence = () => (
  <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4">
    <h2 className="text-lg font-semibold">Agents</h2>
    <div className="grid gap-2" data-testid="agent-list">
      <p>Online local agent <AgentAvailability agentId={AGENT_ONLINE} canRepair localBindingId="binding-online" provider="local/ollama" /></p>
      <p>Offline local agent <AgentAvailability agentId={AGENT_OFFLINE} canRepair localBindingId="binding-offline" provider="local/ollama" /></p>
      <p>Private ChatGPT agent <AgentAvailability agentId={AGENT_ONLINE} canRepair provider="executor/chatgpt" /></p>
      <p>Private PA choice <AgentAvailability agentId={AGENT_BUILTIN} canRepair={false}
        provider="openrouter" builtin={{ systemManaged: true, agentKind: 'personal_assistant', systemSlug: null }} /></p>
      <AgentAvailability agentId={DESIGNER} canRepair={false}
        builtin={{ systemManaged: true, agentKind: 'shared', systemSlug: 'agent-designer' }} />
      <AgentAvailability agentId={CLOUD_BUILTIN} canRepair={false}
        builtin={{ systemManaged: true, agentKind: 'shared', systemSlug: 'dashboard-designer' }} />
      {/* The same PA in a shared channel must not borrow the private selection from cache. */}
      <div data-testid="shared-pa"><AgentAvailability agentId={AGENT_BUILTIN} canRepair={false} /></div>
    </div>
    <div className="border-t border-[color:var(--sep)] pt-3" data-testid="agent-detail">
      <h3 className="font-medium">Unknown local agent</h3>
      <AgentAvailability agentId={AGENT_UNKNOWN} canRepair localBindingId="binding-unknown" provider="local/ollama" />
    </div>
  </section>
)


const localAgent = {
  id: AGENT_ONLINE, name: 'Maxis', role: 'assistant', provider: 'local/ollama',
  localInferenceBindingId: 'binding-online', channelIds: ['local-chat'],
} as AgentRecord

const AvailabilitySurfaces = () => {
  const rows = channelsMenuRows(useFixtureMenuInput())
  const row = rows.agentDmRow({
    id: localAgent.id, agentId: localAgent.id, dmChannelId: 'local-chat', label: 'Maxis',
    localInference: localAgent,
  })
  return <section className="grid gap-3" data-testid="availability-surfaces">
    <div data-testid="local-chat-header"><ChannelHeader
      activeCall={null} activeChannel={null} boundAgents={[localAgent]} chatToolAgents={[localAgent]}
      callEligible={false} callStarting={false} channelUsers={[]}
      hideConversations conversation={{ eyebrow: 'Local conversation', title: 'Maxis' }} conversationRename={null}
      conversationAgent={null} onOpenRoute={() => undefined}
      externalAgentIdentity={null} isExternalAgentConversation={false} isPersonalAssistantConversation={false}
      personalAssistantPresenceCount={0} joinPending={false} onCallButton={() => undefined}
      onJoin={() => undefined} onOpenChatTool={() => undefined} onOpenDetails={() => undefined}
      onOpenMembers={() => undefined} onToggleSearch={() => undefined} searchOpen={false} titleFavorite={null}
      voiceCallActive={false} voiceCallSupported={false}
    /></div>
    <div className="w-72" data-testid="local-channels-menu"><SidebarMenu expansion={nothingFolds}
      model={{ frame: 'aside', id: 'channels', label: 'Channels', groups: [{ id: 'dms', items: { status: 'ready', items: [row] } }] }}
    /></div>
    <div className="flex flex-wrap gap-2">{(['online', 'offline', 'unknown', 'expired', 'short-lived', 'unavailable',
      'reselect', 'shared', 'not-shared', 'busy'] as const)
      .map(mode => <button className="admin-button admin-button-secondary" key={mode} type="button"
        onClick={() => { availabilityMode = mode; void queryClient.invalidateQueries() }}>
        Set model {mode}</button>)}</div>
  </section>
}

const personalAssistant = {
  id: AGENT_BUILTIN, name: 'Personal Assistant', role: 'assistant', provider: 'openrouter',
  systemManaged: true, agentKind: 'personal_assistant', channelIds: ['pa-chat'],
} as AgentRecord
// The worker's own words (localInferenceUnavailableNotice), as the chat renders them.
const REFUSAL = '⚠️ The original local model authority cannot be verified. Press Choose again in this agent’s '
  + `[Settings → Model](/admin/agents/${AGENT_BUILTIN}?tab=settings). If that is refused, sign out and back in `
  + 'first. — this request was not run.'
const paChannel = { id: 'pa-chat', type: 'dm', isGroupDm: false, label: 'Personal Assistant' } as unknown as ChannelRecord

/** What a person sees in their PA conversation when its saved local model needs choosing again. */
const PersonalAssistantConversation = () => {
  const location = useLocation()
  return <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4" data-testid="pa-conversation">
    <ChannelHeader
      activeCall={null} activeChannel={paChannel} boundAgents={[personalAssistant]}
      chatToolAgents={[personalAssistant]}
      callEligible={false} callStarting={false} channelUsers={[]}
      hideConversations conversation={{ eyebrow: 'Personal Assistant', title: 'New conversation' }}
      conversationRename={null} externalAgentIdentity={null} isExternalAgentConversation={false}
      conversationAgent={null} onOpenRoute={() => undefined}
      isPersonalAssistantConversation personalAssistantPresenceCount={0} joinPending={false}
      onCallButton={() => undefined} onJoin={() => undefined} onOpenChatTool={() => undefined}
      onOpenDetails={() => undefined} onOpenMembers={() => undefined} onToggleSearch={() => undefined}
      searchOpen={false} titleFavorite={null} voiceCallActive={false} voiceCallSupported={false}
    />
    <div className="admin-message-markdown" data-testid="pa-refusal">
      <MessageMarkdown renderInlineText={(text) => text}>{REFUSAL}</MessageMarkdown>
    </div>
    <p data-testid="router-location">{location.pathname}{location.search}</p>
  </section>
}

const Fixture = () => (
  strataPicker ? <main className="mx-auto grid max-w-4xl gap-5 p-5 text-[color:var(--tx)]"><Designer /></main> :
  <main className="mx-auto grid max-w-4xl gap-5 p-5 text-[color:var(--tx)]">
    <header>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]">Local inference verification</p>
      <h1 className="text-2xl font-semibold">Local Ollama agents</h1>
    </header>
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4" data-testid="connections">
      <h2 className="text-lg font-semibold">Connected accounts · Local Ollama</h2>
      <LocalOllamaSection />
    </section>
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4" data-testid="executor-detail">
      <h2 className="text-lg font-semibold">Computer detail · Local Ollama</h2>
      <LocalInferenceHostStatus executorId="executor-ollama" empty={<p>No local Ollama host.</p>} />
    </section>
    <Designer />
    <section className="grid gap-3 rounded-xl border border-[color:var(--sep)] p-4" data-testid="personal-computer">
      <PersonalChatgptSection executorId="executor-chatgpt" />
    </section>
    <section className="grid gap-3" data-testid="private-conversation-source">
      <AgentPersonalPlanUsage agentId={AGENT_BUILTIN} />
      <AgentModelChip agentId={AGENT_BUILTIN} model="shared-paid-model" provider="openrouter"
        privateConversation systemManaged />
    </section>
    <Presence />
    <AvailabilitySurfaces />
    <PersonalAssistantConversation />
    <section className="grid gap-5 rounded-xl border border-[color:var(--sep)] p-4" data-testid="policy">
      <h2 className="text-lg font-semibold">Models · Local Ollama policy</h2>
      <LocalInferenceEnablement scope="team" teamId="team-design" />
      <LocalInferenceEnablement scope="user" userId="user-locked" />
    </section>
  </main>
)

await initializeLocalization()
const context = { organizationId: 'fixture-org', teamId: 'team-design' }
const user = { id: 'fixture-owner', roleIds: ['owner'] }
// AgentModelChip scopes tier offers to the viewer, even before private funding resolves.
const session = { me: { context, user }, sessionState: 'authenticated', token: null } as unknown as AuthSessionContextValue
activateTeamContent({ apiOrigin: 'https://fixture.test', userId: user.id, ...context })

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      {/* The team path is the router's basename, exactly as on a tenant host. */}
      <MemoryRouter basename="/unlikeotherai" initialEntries={['/unlikeotherai/admin/channels/pa-chat']}>
        <AuthSessionContext.Provider value={session}>
          <Fixture />
        </AuthSessionContext.Provider>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
