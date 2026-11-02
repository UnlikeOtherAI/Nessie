import { useState } from 'react'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { RecipientBar } from '../../src/components/shared/RecipientBar'
import { MentionInput } from '../../src/components/shared/MentionInput'
import { ModelCombobox } from '../../src/components/features/agents/designer/ModelCombobox'
import type { AgentModelOption, AgentRecord } from '../../src/lib/api-client'
import type { Recipient } from '../../src/lib/channel-compose-recipients'

const models: AgentModelOption[] = [
  { provider: 'fixture', providerDisplayName: 'Fixture', model: 'a', displayName: 'Model A' },
  { provider: 'fixture', providerDisplayName: 'Fixture', model: 'b', displayName: 'Model B' },
]
const agent = { id: 'fixture-agent', name: 'Picker recipient', role: 'assistant', visibility: 'team',
  agentKind: 'shared', systemManaged: false } as AgentRecord

/** Actual shared input owners, with synthetic state and no authenticated network client. */
export const PickerOwners = () => {
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [mention, setMention] = useState('')
  const [model, setModel] = useState<AgentModelOption | null>(models[0]!)
  const [linked, setLinked] = useState(0)
  return <AuthSessionContext.Provider value={{ token: null } as AuthSessionContextValue}>
    <section className="grid gap-4">
      <h2>Shared picker owners</h2>
      <RecipientBar agents={[agent]} closeAfterSelection label="Recipients" onChange={setRecipients}
        placeholder="Choose a recipient" recipients={recipients} token={null} users={[]} />
      <input aria-label="Recipient state" data-nessie-private readOnly value={recipients.map(({ id }) => id).join(',')} />
      <MentionInput entities={[{ id: 'general', name: 'General', type: 'channel', trigger: '#' }]}
        onChange={setMention} onSubmit={() => undefined} placeholder="Mention draft" />
      <input aria-label="Mention state" data-nessie-private readOnly value={mention} />
      <label htmlFor="fixture-model">Model choice</label>
      <ModelCombobox emptyLabel="No models" id="fixture-model" onLinkSubscription={() => setLinked((count) => count + 1)}
        onSelect={setModel} options={models} placeholder="Choose a model" value={model} />
      <input aria-label="Model state" data-nessie-private readOnly value={model?.model ?? ''} />
      <p data-testid="subscription-opened">{linked}</p>
    </section>
  </AuthSessionContext.Provider>
}
