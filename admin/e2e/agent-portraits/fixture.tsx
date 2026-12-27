import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import {
  AGENT_AVATAR_PRESETS,
  DEFAULT_AGENT_AVATAR_STYLE,
  type AgentAvatarStyle,
  type AgentPortraitRedrawStarted,
  type AgentPortraitRedrawSummary,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { PlatformPortraitRedrawSection } from '../../src/components/features/agent-portraits/PlatformPortraitRedrawSection'
import { PortraitRedrawOffer } from '../../src/components/features/agent-portraits/PortraitRedrawOffer'
import {
  PortraitStylePanel,
  type PortraitOrganisation,
} from '../../src/components/features/agent-portraits/PortraitStylePanel'
import { AgentAvatarQuickEdit } from '../../src/components/features/agents/AgentAvatarQuickEdit'
import { TabBar } from '../../src/components/primitives/TabBar'
import { SettingsPanel } from '../../src/components/shared/SettingsPanel'
import type { SettingScope } from '../../src/facades/settings/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import '../../src/styles.css'

/**
 * Appearance › Agent portraits and the agent avatar dialog over mock data, in
 * every state a person can be in, for the pictures the design is judged on.
 * Switches, all in the query string:
 *   page=settings|dialog
 *   theme=<id>                a built-in theme; nessie when absent
 * settings (the style picker, one page for the organisation and the working team):
 *   viewer=manager|reader     an owner or admin, who chooses, or anybody else, who reads
 *   contacts=0                a reader with no owner or admin in their team to name
 *   noteam=1                  a session with no team: the organisation's style alone
 *   style=<preset>|custom     the style in force; friendly-professionals when absent
 *   words=<text>              a custom style's description
 *   setat=team|organization   which level chose it; absent, nobody has
 *   org=<preset>              the organisation's own style
 *   orglock=1                 the organisation made its style the only one
 *   redraw=<free>,<billed>,<uploaded>   what a redraw would do; absent, nothing to redraw
 *   started=1                 the redraw is drawing
 *   state=loading|failed      retry restores the seeded style unless retry=failed
 * dialog (the avatar dialog, opened from the pencil):
 *   style=, setat=, lock=organization|team   the style the person's team resolves to
 * operations (System health's one-off redraw, a platform super-admin's):
 *   page=operations
 */
const params = new URLSearchParams(window.location.search)
const preset = AGENT_AVATAR_PRESETS.find((entry) => entry === params.get('style'))
const seedStyle: AgentAvatarStyle = params.get('style') === 'custom'
  ? { custom: params.get('words') ?? 'Watercolour sea creatures in knitted jumpers', preset: 'custom' }
  : preset ? { preset } : DEFAULT_AGENT_AVATAR_STYLE
const scopeParam = (name: string): SettingScope | null => {
  const value = params.get(name)
  return value === 'team' || value === 'organization' || value === 'user' ? value : null
}
const CONTACTS = ['Olivia Owner', 'Adam Admin']
const TEAM = 'Product'

const SettingsFixture = () => {
  const canManage = params.get('viewer') !== 'reader'
  const noTeam = params.get('noteam') === '1'
  const orgPreset = AGENT_AVATAR_PRESETS.find((entry) => entry === params.get('org'))
  const [organisation, setOrganisation] = useState<PortraitOrganisation>({
    locked: params.get('orglock') === '1',
    style: orgPreset ? { preset: orgPreset } : null,
  })
  const [own, setOwn] = useState<AgentAvatarStyle | null>(scopeParam('setat') === 'team' || noTeam ? seedStyle : null)
  const counts = (params.get('redraw') ?? '').split(',').map(Number)
  const seededSummary: AgentPortraitRedrawSummary | null = params.get('redraw')
    ? { billed: counts[1] ?? 0, current: 2, free: counts[0] ?? 0, style: seedStyle, uploaded: counts[2] ?? 0 }
    : null
  const [summary, setSummary] = useState(seededSummary)
  const [started, setStarted] = useState<AgentPortraitRedrawStarted | null>(
    params.get('started') === '1' && seededSummary ? { billed: seededSummary.billed, free: seededSummary.free } : null,
  )
  const [changed, setChanged] = useState(false)
  const inherited = organisation.style ?? (scopeParam('setat') === 'organization' ? seedStyle : null)
  const style = own ?? inherited ?? DEFAULT_AGENT_AVATAR_STYLE
  // A change of style makes every drawn portrait out of date, as the server would count it.
  const restyle = (next: AgentAvatarStyle) => {
    setStarted(null)
    setChanged(true)
    setSummary({ billed: 5, current: 0, free: 3, style: next, uploaded: 2 })
  }
  const [state, setState] = useState(params.get('state'))

  return (
    <PortraitStylePanel
      canManage={canManage}
      contacts={canManage || params.get('contacts') === '0' ? [] : CONTACTS}
      failed={state === 'failed'}
      level={state === 'loading' || state === 'failed' ? null : {
        lockedHere: false,
        lockReason: !noTeam && organisation.locked ? 'This is set at the organisation level and cannot be changed here.' : null,
        setAt: own ? (noTeam ? 'organization' : 'team') : inherited ? 'organization' : null,
        style,
      }}
      onLevelChange={(next) => {
        setOwn(next)
        restyle(next ?? inherited ?? DEFAULT_AGENT_AVATAR_STYLE)
        return Promise.resolve()
      }}
      onOrganisationChange={(next) => {
        setOrganisation(next)
        if (!own || next.locked) restyle(next.style ?? DEFAULT_AGENT_AVATAR_STYLE)
        return Promise.resolve()
      }}
      onRetry={() => setState(params.get('retry'))}
      organisation={canManage && !noTeam ? organisation : null}
      owner={noTeam ? { kind: 'organisation' } : { kind: 'team', name: TEAM }}
      retrying={false}
      redraw={canManage ? (
        <PortraitRedrawOffer
          announce={changed}
          failed={false}
          onRedraw={() => summary && setStarted({ billed: summary.billed, free: summary.free })}
          started={started}
          starting={false}
          summary={summary}
        />
      ) : null}
    />
  )
}

const AGENT = {
  avatarAttachmentId: null,
  avatarBackgroundColor: '#D9F0D3',
  id: '80000000-0000-4000-8000-000000000001',
  name: 'Fin',
  role: 'Sales Director',
  systemPrompt: '',
} as unknown as AgentRecord

/** The scoped-settings read the dialog makes, answered as the server would for this address. */
const installDialogApi = () => {
  const lock = scopeParam('lock')
  const original = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes('/api/v1/agents/super/agent-portraits/redraw')) {
      return Promise.resolve(new Response(JSON.stringify({ data: { agents: 107, kept: 5, listingPortraits: 18 } }),
        { headers: { 'content-type': 'application/json' }, status: init?.method === 'POST' ? 202 : 200 }))
    }
    if (!url.includes('/api/v1/workflows/settings/scoped')) return original(input, init)
    return Promise.resolve(new Response(JSON.stringify({ data: {
      settings: [{
        canEdit: lock === null,
        key: 'agentAvatar.style',
        lockedAtScope: lock,
        lockedHere: false,
        setAtScope: scopeParam('setat') ?? 'team',
        value: seedStyle,
      }],
    } }), { headers: { 'content-type': 'application/json' }, status: 200 }))
  }
}

const Fixture = () => {
  if (params.get('page') === 'operations') {
    return (
      <main className="flex min-h-screen flex-col gap-4 bg-[color:var(--main)] p-8 text-[color:var(--tx)]">
        <PlatformPortraitRedrawSection />
      </main>
    )
  }
  if (params.get('page') === 'dialog') {
    return (
      <main className="flex min-h-screen items-start gap-4 bg-[color:var(--main)] p-8 text-[color:var(--tx)]">
        <AgentAvatarQuickEdit agent={AGENT} canEdit size="xl" />
      </main>
    )
  }
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)]">
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        <SettingsPanel title="Appearance">
          <div className="settings-content-stack">
            <div>
              <TabBar
                ariaLabel="Appearance"
                idPrefix="appearance"
                items={[
                  { label: 'Colours', value: 'colours' }, { label: 'Sections', value: 'sections' },
                  { label: 'Styles', value: 'styles' }, { label: 'Agent portraits', value: 'portraits' },
                ]}
                onChange={() => undefined}
                value="portraits"
              />
            </div>
            <SettingsFixture />
          </div>
        </SettingsPanel>
      </main>
    </div>
  )
}

// Only the operations page needs a signed-in platform super-admin.
const session = {
  me: params.get('page') === 'operations' ? { user: { superAdmin: true } } : null,
  token: null,
} as AuthSessionContextValue
const client = createApiClient({ baseUrl: '', token: 'agent-portraits-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent portraits fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
installDialogApi()
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <AuthSessionContext.Provider value={session}>
          <BrowserRouter><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></BrowserRouter>
        </AuthSessionContext.Provider>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
