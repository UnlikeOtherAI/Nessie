import { useState, type ReactNode } from 'react'
import { DataTable } from '../../src/components/shared/DataTable'
import { Section } from '../../src/components/shared/PageBody'
import { Pill } from '../../src/components/primitives/Pill'
import { Notice } from '../../src/components/primitives/Notice'
import { businesses, exampleNumber, type BusinessKey, type DesignProps } from './model'

export const Action = ({ children, onClick, secondary = false, disabled = false }: {
  children: ReactNode; onClick: () => void; secondary?: boolean; disabled?: boolean
}) => (
  <button className={`admin-button ${secondary ? 'admin-button-secondary' : 'admin-button-primary'} min-h-11`}
    disabled={disabled} onClick={onClick} type="button">{children}</button>
)

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="grid min-w-0 gap-2 text-sm font-medium">{label}{children}</label>
)

export const Setup = ({ scenario, business, go, entities, addBusiness, draft, setDraft }: DesignProps) => {
  const entity = entities[business]
  const [selected, setSelected] = useState<BusinessKey>(business)
  const numberCountry = draft.country || entity.code
  const [existing, setExisting] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [filename, setFilename] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [companyCountry, setCompanyCountry] = useState('CZ')
  const number = exampleNumber(numberCountry)

  if (scenario === 'business') return (
    <>
      <p className="sms-intro">Which business will use this number?</p>
      <p className="sms-muted">One organisation can contain several legal businesses. Each is verified separately.</p>
      <fieldset className="grid gap-3">
        <legend className="sr-only">Legal business</legend>
        {Object.entries(entities).map(([key, item]) => (
          <label className={`sms-choice ${selected === key ? 'sms-choice-selected' : ''}`} key={key}>
            <input checked={selected === key} name="business" onChange={() => setSelected(key as BusinessKey)} type="radio" />
            <span><strong className="block">{item.name}</strong><span className="sms-muted">{item.country}</span></span>
            <Pill tone={key === 'uk' ? 'success' : 'muted'} uppercase={false}>
              {key === 'uk' ? 'Business details saved' : 'Details needed'}
            </Pill>
          </label>
        ))}
      </fieldset>
      <div className="sms-actions"><Action onClick={() => {
        setDraft({ ...draft, country: entities[selected].code, agent: 'none' }, selected); go('number', selected)
      }}>Continue</Action>
        <Action onClick={() => go('new-business')} secondary>Add a legal business</Action></div>
    </>
  )
  if (scenario === 'new-business') return (
    <form className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      addBusiness({ name: companyName, code: companyCountry,
        country: companyCountry === 'GB' ? 'United Kingdom' : 'Czech Republic', number: '' })
    }}>
      <p className="sms-intro">Add a business to UnlikeOtherAI</p>
      <p className="sms-muted">This adds a legal business for phone registration. Your organisation and teams stay the same.</p>
      <Field label="Registered business name"><input className="admin-input" required value={companyName}
        onChange={(event) => setCompanyName(event.target.value)} placeholder="Name on your company register" /></Field>
      <Field label="Country of registration"><select className="admin-input" value={companyCountry}
        onChange={(event) => setCompanyCountry(event.target.value)}>
        <option value="CZ">Czech Republic</option><option value="GB">United Kingdom</option>
      </select></Field>
      <Field label="Company registration number"><input className="admin-input" required placeholder="Registration number" /></Field>
      <button className="admin-button admin-button-primary min-h-11 justify-self-start" type="submit">Save business</button>
    </form>
  )
  if (scenario === 'number') return (
    <>
      <p className="sms-intro">Choose how to get your SMS number</p>
      <p className="sms-muted">For {entity.name}. Number availability and requirements depend on the country.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Number country"><select className="admin-input"
          onChange={(event) => setDraft({ ...draft, country: event.target.value })}
          value={numberCountry}><option value="GB">United Kingdom</option><option value="CZ">Czech Republic</option>
          <option value="US">United States</option></select></Field>
        <Field label="Number source"><select className="admin-input" value={existing ? 'existing' : 'new'}
          onChange={(event) => setExisting(event.target.value === 'existing')}>
          <option value="new">Get a new number</option><option value="existing">Use an existing Twilio number</option>
        </select></Field>
      </div>
      {existing ? <>
        <Field label="SMS number"><input className="admin-input" placeholder="+44…" type="tel" /></Field>
        <p className="sms-muted">Your administrator connects the Twilio account securely. Nessie then checks ownership,
          SMS support and registration before adding the number.</p>
      </> : <Section title="Two-way SMS" description="Illustrative availability. No number is reserved in this preview.">
        <DataTable expandable={false} label="Available SMS numbers" rowKey={(row) => row.number}
          rows={[{ number: numberCountry === 'GB' ? businesses.uk.number : numberCountry === 'CZ'
            ? businesses.cz.number : '+1 202 555 0148', kind: numberCountry === 'GB' ? 'Mobile' : 'Local' }]}
          columns={[
            { key: 'number', header: 'Number', render: (row) => <strong>{row.number}</strong> },
            { key: 'kind', header: 'Type', render: (row) => row.kind },
            { key: 'sms', header: 'Messaging', render: () => 'Send & receive' },
          ]} />
        <p className="sms-muted">Monthly rental and message rates appear before purchase. No live pricing is loaded here.</p>
      </Section>}
      {numberCountry === 'US' ? <Notice tone="info">US business messaging also needs brand and campaign registration.
        Getting a number does not enable sending.</Notice> : null}
      <Action onClick={() => go('requirements')}>Check requirements</Action>
    </>
  )
  if (scenario === 'requirements') return (
    <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); go('review') }}>
      <p className="sms-intro">Verify {entity.name}</p>
      <Notice tone="info">Example requirements only. The live form will use Twilio’s requirements for your
        business and the selected number.</Notice>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Registered business name"><input className="admin-input" defaultValue={entity.name} required /></Field>
        <Field label="Company registration number"><input className="admin-input" required placeholder="Registration number" /></Field>
      </div>
      <Field label="Registered address"><textarea className="admin-input" rows={2} required placeholder="Street, city, postal code and country" /></Field>
      <Field label="Company registration document"><input accept=".pdf,.jpg,.jpeg,.png" className="admin-input" type="file"
        onChange={(event) => setFilename(event.target.files?.[0]?.name ?? '')} /></Field>
      <p className="sms-muted">{filename ? `${filename} selected. ` : ''}Files stay in this browser during the preview.
        In Nessie, only authorised administrators and the verification provider can access these documents.</p>
      <label className="flex items-start gap-3 text-sm"><input checked={confirmed} className="mt-1" type="checkbox"
        onChange={(event) => setConfirmed(event.target.checked)} />
        I am authorised to register this business for messaging.</label>
      <button className="admin-button admin-button-primary min-h-11 justify-self-start"
        disabled={!confirmed || !filename} type="submit">
        Submit for verification</button>
    </form>
  )
  if (scenario === 'purchase') return (
    <>
      <Pill tone="success" uppercase={false}>Business verification approved</Pill>
      <p className="sms-intro">Get {number} for {entity.name}</p>
      <Notice tone="info">Example quote for design review. These amounts are illustrative, not live Twilio prices.</Notice>
      <dl className="sms-facts"><div><dt>Number rental</dt><dd>£2.00 / month</dd></div>
        <div><dt>Outbound SMS</dt><dd>£0.05 / segment</dd></div>
        <div><dt>Incoming SMS</dt><dd>£0.01 / segment</dd></div></dl>
      <p className="sms-muted">Actual charges and applicable taxes will be shown before a real purchase.
        Longer messages and some characters use multiple segments. Messaging approval may still be required after purchase.</p>
      <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={confirmed} className="mt-1"
        onChange={(event) => setConfirmed(event.target.checked)} />I confirm this business, number and recurring charges.</label>
      <Action disabled={!confirmed} onClick={() => go('registration')}>Confirm number purchase</Action>
    </>
  )
  if (scenario === 'registration') return (
    <>
      <Pill tone="info" uppercase={false}>Messaging approval pending</Pill>
      <p className="sms-intro">Your number is acquired. Sending is not enabled yet.</p>
      <p>{number} · {entity.name}</p>
      <p className="sms-muted">We are checking the sender registration and allowed destinations.
        We’ll notify you if more business information or a provider-console step is needed.</p>
      <Notice tone="info">Do not share this as your active customer number until setup is complete.</Notice>
      <Action onClick={() => go('channels')} secondary>Back to channels</Action>
    </>
  )
  if (scenario === 'review' || scenario === 'action') return (
    <>
      <Pill tone={scenario === 'action' ? 'warning' : 'info'} uppercase={false}>
        {scenario === 'action' ? 'Action needed' : 'Under review'}</Pill>
      <p className="sms-intro">{scenario === 'action' ? 'Update your business document' : 'Your business verification is under review'}</p>
      <p className="sms-muted">{entity.name} · {entity.country}</p>
      <p>{scenario === 'action' ? 'The address on the document does not match the registered address. Correct the address or add a matching document.'
        : 'We’ll notify you when the provider decides, or if more information is needed. You can leave this page.'}</p>
      <ol className="sms-progress">
        <li><span>✓</span><div><strong>Business information</strong><p>Submitted for this legal business</p></div></li>
        <li><span>{scenario === 'action' ? '!' : '2'}</span><div><strong>Provider review</strong>
          <p>{scenario === 'action' ? 'A replacement document is needed' : 'Waiting for a decision'}</p></div></li>
        <li><span>3</span><div><strong>Number and messaging setup</strong>
          <p>Number purchase, sender registration and allowed destinations</p></div></li>
        <li><span>4</span><div><strong>Turn on the channel</strong>
          <p>Choose who answers and confirm spending limits</p></div></li>
      </ol>
      <div className="sms-actions"><Action onClick={() => go(scenario === 'action' ? 'requirements' : 'channels')}>
        {scenario === 'action' ? 'Update information' : 'Back to channels'}</Action></div>
    </>
  )
  return (
    <>
      <Pill tone="success" uppercase={false}>Ready to activate</Pill>
      <p className="sms-intro">Choose who answers {number}</p>
      <p className="sms-muted">{entity.name} · Business verification and messaging checks complete in this example.</p>
      <Section title="Replies" description="New messages appear in the Sales inbox. A person can take over at any time.">
        <Field label="Automatic replies"><select className="admin-input" value={draft.agent}
          onChange={(event) => setDraft({ ...draft, agent: event.target.value })}>
          <option value="Scout">Scout — Sales agent</option><option value="none">Off — people reply from the inbox</option>
        </select></Field>
        <Field label="When to hand over"><textarea className="admin-input" rows={2}
          value={draft.handover} onChange={(event) => setDraft({ ...draft, handover: event.target.value })} /></Field>
      </Section>
      <Section title="Sending limits" description="These limits apply to people and agents using this number.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Allowed destinations"><select className="admin-input"><option>{entity.country} only</option></select></Field>
          <Field label="Monthly message budget (GBP)"><input className="admin-input" min="1" type="number" value={draft.budget}
            onChange={(event) => setDraft({ ...draft, budget: event.target.value })} /></Field>
        </div>
        <p className="sms-muted">Sending pauses at the budget. Number rental is separate. A phone number alone is not consent to sales messages.</p>
      </Section>
      <label className="flex items-start gap-3 text-sm"><input checked={confirmed} type="checkbox" className="mt-1"
        onChange={(event) => setConfirmed(event.target.checked)} />
        I confirm the business, number, reply settings and sending limits above.</label>
      <Action disabled={!confirmed || Number(draft.budget) <= 0} onClick={() => {
        setDraft(draft); go('active')
      }}>Activate SMS channel</Action>
    </>
  )
}
