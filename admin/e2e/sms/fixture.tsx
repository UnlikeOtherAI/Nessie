import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useSearchParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { PageBody } from '../../src/components/shared/PageBody'
import { HelpButton, HelpRail, HelpRailLayout, HelpRailSection, useHelpRail } from '../../src/components/shared/HelpRail'
import { SidebarMenu, nothingFolds, type SidebarMenuModel } from '../../src/components/shared/sidebar-menu'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { Setup } from './setup'
import { Channels } from './channels'
import { Conversation } from './conversation'
import { businesses, scenarios, isScenario, type Scenario, type BusinessKey, type Business, type SmsDraft } from './model'
import '../../src/styles.css'
import './preview.css'

const titles: Record<Scenario, string> = {
  empty: 'SMS channels', channels: 'Channels', business: 'Set up SMS', 'new-business': 'Add a legal business',
  number: 'Choose a number', requirements: 'Business verification', review: 'SMS setup', action: 'SMS setup',
  purchase: 'Confirm your number', registration: 'SMS setup',
  activate: 'Activate SMS', active: 'SMS channel', agent: 'Scout', inbox: 'Demo for Alex', failed: 'Demo for Alex',
  unknown: 'Demo for Alex', optout: 'Demo for Alex',
}

const Fixture = () => {
  const [params, setParams] = useSearchParams()
  const raw = params.get('scenario')
  const scenario = isScenario(raw) ? raw : 'channels'
  const [entities, setEntities] = useState<Record<string, Business>>(businesses)
  const requestedBusiness = params.get('business') ?? 'uk'
  const business: BusinessKey = entities[requestedBusiness] ? requestedBusiness : 'uk'
  const [drafts, setDrafts] = useState<Record<string, SmsDraft>>({})
  const draft: SmsDraft = drafts[business] ?? { country: '', agent: business === 'uk' && scenario !== 'activate' ? 'Scout' : 'none',
    budget: '25', handover: 'Ask a person about pricing exceptions, complaints or anything you cannot answer confidently.', paused: false }
  const setDraft = (next: SmsDraft, entity = business) => setDrafts((current) => ({ ...current, [entity]: next }))
  const [menuOpen, setMenuOpen] = useState(false)
  const help = useHelpRail('sms-design')
  const go = (next: Scenario, entity: BusinessKey = business) => {
    setParams({ scenario: next, business: entity })
    setMenuOpen(false)
  }
  const menu: SidebarMenuModel = {
    id: 'clients', frame: 'aside', label: 'Sales', groups: [{
      id: 'sales', header: { label: 'Sales', collapsible: false }, items: { status: 'ready', items: [
        { id: 'inbox', kind: 'row', label: 'Inbox', leading: { icon: 'inbox' }, onSelect: () => go('inbox'),
          selection: ['inbox', 'failed', 'unknown', 'optout'].includes(scenario) ? 'current' : undefined },
        { id: 'channels', kind: 'row', label: 'Channels', leading: { icon: 'message' }, onSelect: () => go('channels'),
          selection: !['inbox', 'failed', 'unknown', 'optout', 'agent'].includes(scenario) ? 'current' : undefined },
        { id: 'agent', kind: 'row', label: 'Scout', onSelect: () => go('agent'), selection: scenario === 'agent' ? 'current' : undefined },
      ] },
    }],
  }
  const conversation = ['inbox', 'failed', 'unknown', 'optout'].includes(scenario)
  const list = ['empty', 'channels', 'active', 'agent'].includes(scenario)
  const addBusiness = (entity: Business) => {
    const id = `example-${Object.keys(entities).length}`
    setEntities({ ...entities, [id]: entity })
    go('business', id)
  }
  const props = { business, scenario, go, entities, addBusiness, draft, setDraft }
  const back: Partial<Record<Scenario, Scenario>> = {
    business: 'channels', 'new-business': 'business', number: 'business', requirements: 'number',
    review: 'channels', action: 'channels', activate: 'channels', active: 'channels', agent: 'channels',
    purchase: 'number', registration: 'channels',
    inbox: 'channels', failed: 'channels', unknown: 'channels', optout: 'channels',
  }
  return (
    <div className="sms-preview">
      <div className="sms-design-bar"><strong>Design preview</strong><span>No numbers purchased. No messages sent.</span>
        {scenario === 'review' || scenario === 'registration' ? <button className="sms-simulation"
          onClick={() => go(scenario === 'review' ? 'purchase' : 'activate')} type="button">Simulate provider approval →</button> : null}
        <label>View <select aria-label="Preview state" value={scenario} onChange={(event) => go(event.target.value as Scenario)}>
          {scenarios.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>
      <div className="sms-product-bar"><strong>Nessie</strong><span>UnlikeOtherAI <span aria-hidden> / </span> Growth team</span>
        <button className="sms-menu-button" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} type="button">Sales menu</button></div>
      <div className="sms-workspace">
        <div className={`sms-sidebar ${menuOpen ? 'sms-sidebar-open' : ''}`}><SidebarMenu model={menu} expansion={nothingFolds} /></div>
        <main className="sms-main"><HelpRailLayout wide={help.wide} open={help.open} onClose={() => help.setOpen(false)} rail={(
          <HelpRail id="sms-help" onClose={() => help.setOpen(false)}>
            <HelpRailSection title={conversation ? 'One conversation, one responder' : 'A channel for your team'}>
              {conversation ? 'Scout answers until a person takes over. Taking over pauses automatic replies in this conversation. Resume them when you are ready.'
                : 'SMS arrives in the existing Sales inbox. A number belongs to one team, even when the organisation has several businesses.'}
            </HelpRailSection>
            <HelpRailSection title="Which business?">The Ltd and s.r.o. are separate legal businesses under UnlikeOtherAI.
              Each has its own registrations. The business receiving the number must meet that country’s requirements.
            </HelpRailSection>
            <HelpRailSection title={conversation ? 'Permission to send' : 'When can we send?'}>
              {conversation ? 'A phone number or an earlier enquiry is not blanket marketing permission. Opt-outs stop SMS for people and agents.'
                : 'Only after the number supports two-way SMS, the required registrations are approved and destinations are enabled. A number being available does not guarantee eligibility.'}
            </HelpRailSection>
            <HelpRailSection title="Costs">Numbers have a monthly rental. Messages are charged by segment, so long messages
              and some characters cost more. Spending limits apply before sending.</HelpRailSection>
          </HelpRail>
        )}>
          <ScreenHeader title={titles[scenario]} flowOwnsBack backLabel="Back" onBack={back[scenario] ? () => go(back[scenario]!) : undefined}
            leading={<span aria-hidden className="text-lg">{conversation ? '↔' : '▤'}</span>}
            actions={scenario === 'channels' ? [{ id: 'add', icon: 'plus', label: 'Add SMS channel', primary: true,
              priority: 100, onSelect: () => go('business') }] : []} />
          <div className="sms-context"><span>{conversation ? '+44 7700 900456 · Alex Morgan' : 'Sales / Channels'}
            </span>{!help.open ? <HelpButton onClick={() => help.setOpen(true)} /> : null}</div>
          <PageBody>
            {conversation ? <Conversation {...props} key={`${scenario}:${business}`} />
              : list ? <Channels {...props} key={`${scenario}:${business}`} /> : <Setup {...props} key={`${scenario}:${business}`} />}
          </PageBody>
        </HelpRailLayout></main>
      </div>
      <div className="sms-preview-footer">Example organisation · {Object.keys(entities).length} legal businesses · {entities[business].name}</div>
    </div>
  )
}

await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('SMS fixture root is missing')
const client = createApiClient({ baseUrl: '', token: 'sms-design-fixture' })
createRoot(root).render(<QueryClientProvider client={new QueryClient()}><ApiClientProvider client={client}>
  <BrowserRouter><LocalBackProvider>
  <Fixture />
</LocalBackProvider></BrowserRouter></ApiClientProvider></QueryClientProvider>)
