import { DataTable } from '../../src/components/shared/DataTable'
import { Section } from '../../src/components/shared/PageBody'
import { IdentityTile } from '../../src/components/primitives/IdentityTile'
import { Pill } from '../../src/components/primitives/Pill'
import { Notice } from '../../src/components/primitives/Notice'
import { Action, Field } from './setup'
import { businesses, exampleNumber, type BusinessKey, type DesignProps } from './model'

export const AgentMark = () => <IdentityTile size={40} imageUrl={null} fallback={{ kind: 'glyph', glyph: '🦊' }} label="Scout" />

export const Channels = ({ scenario, business, go, entities, draft, setDraft }: DesignProps) => {
  const paused = draft.paused
  const agentEnabled = draft.agent !== 'none'
  const entity = entities[business]
  if (scenario === 'empty') return (
    <div className="sms-welcome">
      <span className="sms-welcome-icon" aria-hidden>↗</span>
      <h2>Give your customers a number to text</h2>
      <p>Answer SMS in your Sales inbox, or let an agent handle replies.
        Your team can see the conversation and take over whenever needed.</p>
      <Action onClick={() => go('business')}>Set up SMS</Action>
      <p className="sms-muted">You’ll choose the legal business, verify it and set up a number before anything can be sent.</p>
    </div>
  )
  if (scenario === 'channels') return (
    <>
      <p className="sms-muted">Channels available to the Growth team.</p>
      <DataTable label="SMS channels" expandable={false} rowKey={(row) => row.id} layout="fixed"
        rows={[
          { id: 'uk' as BusinessKey, label: 'UK sales', state: 'Active', agent: 'Scout' },
          { id: 'cz' as BusinessKey, label: 'Czech sales', state: 'Under review', agent: 'Not assigned yet' },
        ]}
        onRowClick={(row) => go(row.id === 'uk' ? 'active' : 'review', row.id)}
        rowActionLabel={(row) => `Open ${row.label}`}
        columns={[
          { key: 'channel', header: 'SMS channel', render: (row) => <div className="grid gap-1"><strong>{row.label}</strong>
            <span className="sms-muted">{row.id === 'uk' ? businesses.uk.number : 'Number not acquired yet'}</span>
            <span className="sms-muted">{entities[row.id].name}</span>
            <span className="sms-muted sm:hidden">{row.agent}</span></div> },
          { key: 'status', header: 'Status', render: (row) => <Pill tone={row.id === 'uk' ? 'success' : 'info'} uppercase={false}>
            {row.state}</Pill> },
          { key: 'agent', header: 'Replies', secondary: true, render: (row) => row.agent },
        ]} />
      <p className="sms-muted">Active channels can send and receive. Under review means the provider has not approved setup yet.</p>
    </>
  )
  if (scenario === 'agent') return (
    <>
      <div className="flex items-center gap-3"><AgentMark /><div><h2 className="text-xl font-semibold">Scout</h2>
        <p className="sms-muted">Sales agent · Growth team</p></div></div>
      <Section title="Communication channels" description="The numbers and inboxes Scout may use to talk to customers.">
        <DataTable label="Scout’s channels" expandable={false} rowKey={(row) => row.id}
          rows={[{ id: 'sms', name: 'UK sales', address: businesses.uk.number }]}
          onRowClick={() => go('active', 'uk')} rowActionLabel={() => 'Open UK sales channel'}
          columns={[
            { key: 'channel', header: 'Channel', render: (row) => <div><strong>SMS · {row.name}</strong><p>{row.address}</p>
              <p className="sms-muted">{businesses.uk.name}</p></div> },
            { key: 'role', header: 'Role', render: () => 'Automatic replies' },
          ]} />
      </Section>
      <div className="sms-actions"><Action onClick={() => go('inbox')}>Open SMS conversations</Action>
        <Action onClick={() => go('business')} secondary>Add an SMS channel</Action></div>
    </>
  )
  return (
    <>
      <div className="flex flex-wrap items-center gap-3"><Pill tone={paused ? 'warning' : 'success'} uppercase={false}>
        {paused ? 'Sending paused' : 'Active'}</Pill>
        <span className="sms-muted">SMS · {exampleNumber(draft.country || entity.code)}</span></div>
      <p className="sms-intro">{business === 'uk' ? 'UK sales' : 'Czech sales'}</p>
      <dl className="sms-facts"><div><dt>Legal business</dt><dd>{entity.name}</dd></div>
        <div><dt>Team</dt><dd>Growth</dd></div><div><dt>Allowed destinations</dt><dd>{entity.country}</dd></div></dl>
      <Section title="Who answers" description="People can take over individual conversations from the inbox.">
        <div className="flex flex-wrap items-center gap-3"><AgentMark /><div className="flex-1"><strong>Scout</strong>
          <p className="sms-muted">{agentEnabled ? 'Answers new messages automatically' : 'Automatic replies are off'}</p></div>
          <Action onClick={() => go('agent')} secondary>View agent</Action></div>
        <Field label="Automatic replies"><select className="admin-input" value={agentEnabled ? 'on' : 'off'}
          onChange={(event) => setDraft({ ...draft, agent: event.target.value === 'on' ? 'Scout' : 'none' })}>
          <option value="on">On — Scout</option>
          <option value="off">Off — people reply</option></select></Field>
        <p className="sms-muted">Handover contact: Maya. {draft.handover}</p>
      </Section>
      <Section title="Sending" description={`£${draft.budget} monthly message budget. Rental is billed separately.`}>
        {paused ? <Notice tone="warning">People and agents cannot send. Incoming messages still arrive in the inbox.</Notice>
          : <p className="sms-muted">Text replies are available. Opted-out customers are blocked from further SMS.</p>}
        <div className="sms-actions"><Action onClick={() => go('inbox')}>Open SMS inbox</Action>
          <Action secondary onClick={() => setDraft({ ...draft, paused: !paused })}>
            {paused ? 'Resume sending' : 'Pause sending'}</Action></div>
      </Section>
    </>
  )
}
