import { useState } from 'react'
import { TabBar } from '../../src/components/primitives/TabBar'
import { Pill } from '../../src/components/primitives/Pill'
import { Notice } from '../../src/components/primitives/Notice'
import { IdentityTile } from '../../src/components/primitives/IdentityTile'
import { useTabParam } from '../../src/navigation/useTabParam'
import { Action } from './setup'
import { AgentMark } from './channels'
import type { DesignProps } from './model'

const modes = ['reply', 'note'] as const

export const Conversation = ({ scenario, business, go, entities, draft }: DesignProps) => {
  const [owner, setOwner] = useState<'agent' | 'you'>(draft.agent === 'none' ? 'you' : 'agent')
  const [mode, setMode] = useTabParam('compose', modes, scenario === 'optout' ? 'note' : 'reply')
  const [reply, setReply] = useState('')
  const [note, setNote] = useState('')
  const [messages, setMessages] = useState<Array<{ text: string; note: boolean }>>([])
  const [resolved, setResolved] = useState(false)
  const optedOut = scenario === 'optout'
  const unknown = scenario === 'unknown'
  const failed = scenario === 'failed'
  const disabled = mode === 'reply' && (owner === 'agent' || optedOut || unknown || draft.paused)
  const text = mode === 'reply' ? reply : note
  const answered = messages.some((message) => !message.note)
  const status = optedOut ? 'Opted out' : unknown ? 'Checking delivery' : failed && !answered ? 'Not delivered'
    : resolved ? 'Resolved' : answered ? 'Waiting for Alex' : 'Needs reply'

  return (
    <div className="sms-thread">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={resolved || answered ? 'muted' : 'warning'} uppercase={false}>{status}</Pill>
        <span className="sms-muted">SMS · {business === 'uk' ? 'UK sales' : 'Czech sales'} · {entities[business]!.name}</span>
      </div>
      {optedOut ? <Notice tone="warning"><strong>Texting is off for Alex.</strong> Alex asked us to stop.
        You can still add internal notes. People and agents cannot send further texts.</Notice> : <>
      <div className="sms-owner">{owner === 'agent' ? <AgentMark /> : <IdentityTile size={40} imageUrl={null}
        fallback={{ kind: 'initials', text: 'You' }} label="You" />}<div className="flex-1">
        <strong>{owner === 'agent' ? 'Scout is responsible' : 'You are responsible'}</strong>
        <p className="sms-muted">{unknown ? 'Delivery is being checked. Internal notes are available.'
          : owner === 'agent' ? 'Take over to reply yourself.' : 'Scout’s automatic replies are paused for this conversation.'}</p></div>
        <Action secondary onClick={() => setOwner(owner === 'agent' ? 'you' : 'agent')}>
          {owner === 'agent' ? 'Take over' : 'Resume agent replies'}</Action></div>
      </>}
      {failed && !answered ? <Notice tone="warning">Scout’s last text did not reach Alex. Scout will not retry.
        Take over to check the number and write a new message.</Notice> : null}
      {unknown ? <Notice tone="warning">We do not know yet whether Scout’s last text reached Alex.
        Texting is paused so Alex does not get it twice.
        We’ll notify you when delivery is confirmed or needs your attention.</Notice> : null}
      {draft.paused ? <Notice tone="warning">Sending is paused for this channel.
        Incoming messages and internal notes remain available.</Notice> : null}
      <div className="sms-transcript" aria-label="Conversation history">
        <p className="sms-date">Today, 8 October</p>
        <article className="sms-message"><strong>Alex Morgan <span>10:14</span></strong>
          <p>Hello, could we arrange a demo for next week?</p></article>
        <article className="sms-message sms-message-out"><strong>Scout <span>10:15 · SMS</span></strong>
          <p>Hi Alex, I’m Scout, UnlikeOtherAI’s sales assistant. Happy to help. Would Tuesday at 10 work?</p>
          <span className="sms-muted">Delivered</span></article>
        <article className="sms-message"><strong>Alex Morgan <span>10:18</span></strong>
          <p>{optedOut ? 'Please stop texting me.' : 'Tuesday works. Could you send over the pricing beforehand?'}</p></article>
        {failed || unknown ? <article className="sms-message sms-message-out"><strong>Scout <span>10:19 · SMS</span></strong>
          <p>I’ll ask our team to send you a quote before the demo.</p>
          <span className="sms-muted">{failed ? 'Not delivered' : 'Delivery unconfirmed'}</span></article> : null}
        {messages.map((message, index) => <article className={`sms-message ${message.note ? 'sms-message-note' : 'sms-message-out'}`}
          key={index}><strong>You <span>{message.note ? 'Internal note' : 'SMS'}</span></strong><p>{message.text}</p>
          <span className="sms-muted">{message.note ? 'Only your team can see this' : 'Simulated send · no SMS sent'}</span></article>)}
      </div>
      <div className="sms-composer">
        <TabBar ariaLabel="Message type" value={mode} onChange={setMode}
          items={[{ value: 'reply', label: 'SMS reply' }, { value: 'note', label: 'Internal note' }]} />
        <textarea aria-label={mode === 'reply' ? 'SMS reply' : 'Internal note'} className="admin-input w-full" rows={3}
          disabled={disabled} value={text} onChange={(event) => mode === 'reply' ? setReply(event.target.value) : setNote(event.target.value)}
          placeholder={mode === 'note' ? 'Leave a note for your team…' : optedOut ? 'SMS is blocked for this customer'
            : unknown ? 'Waiting for delivery confirmation' : owner === 'agent' ? 'Take over to reply to Alex' : 'Write a text message…'} />
        <div className="sms-compose-footer"><span className="sms-muted">{mode === 'note' ? 'Only visible to your team'
          : `${reply.length} characters · Longer texts and some characters use multiple billable SMS segments`}</span>
          <Action disabled={disabled || !text.trim()} onClick={() => {
            setMessages([...messages, { text, note: mode === 'note' }]); if (mode === 'note') setNote(''); else setReply('')
          }}>{mode === 'note' ? 'Add note' : 'Send SMS'}</Action></div>
      </div>
      <div className="sms-actions"><Action secondary onClick={() => setResolved(!resolved)}>{resolved ? 'Reopen' : 'Resolve'}</Action>
        <button className="sms-link" onClick={() => go('active', business)} type="button">View SMS channel</button></div>
    </div>
  )
}
