import { AppWindow, Chip, Msg, Steps, workspaceSidebar } from './chrome'
import { useScene, type Beat, type SceneProps, type Step } from './engine'
import { Analysis, DraftList, MailCard } from './widgets'

// An email lands in the sales agent's own mailbox; it researches the sender,
// writes up the lead in #sales and drafts a reply for a person to approve.
// The company and the person writing are illustrative.

const salesSteps: Step[] = [
  { id: 'idle', ms: 1200 },
  { id: 'mail', ms: 1800 },
  { id: 'look0', ms: 1100 },
  { id: 'look1', ms: 1100 },
  { id: 'look2', ms: 1100 },
  { id: 'analysis', ms: 1600 },
  { id: 'draft', ms: 1200 },
  { id: 'toApprove', ms: 700, aim: 'approve-reply' },
  { id: 'approved', ms: 1000, aim: 'approve-reply', click: true },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3600, still: true },
  { id: 'reset', ms: 600 },
]

/** Every word the scene shows; the site passes its own language, English is the default. */
export type SalesSceneCopy = {
  beats: { mail: string; analysis: string; approved: string }
  morning: string
  mailSubject: string
  mailSnippet: string
  /** Three lines, one per lookup step. */
  lookups: string[]
  verdict: string
  analysis: {
    fit: string
    fitValue: string
    need: string
    needValue: string
    plan: string
    planValue: string
    next: string
    nextValue: string
  }
  draftSubject: string
  replied: string
  composer: string
  /** The channel's subtitle; `{{address}}` is the agent's mailbox. */
  sub: string
  /** The first tab is the selected one. */
  tabs: string[]
  toast: { mail: string; ping: string; pingTitle: string }
}

export const salesSceneEnglish: SalesSceneCopy = {
  analysis: {
    fit: 'Fit',
    fitValue: 'High',
    need: 'Need',
    needValue: 'Carrier email and dispatch scheduling',
    next: 'Next step',
    nextValue: 'Demo call this week',
    plan: 'Plan',
    planValue: 'Nessie Cloud · 40 seats · €120 a month',
  },
  beats: { analysis: 'Lead analysed', approved: 'Reply sent', mail: 'New email to sales@' },
  composer: 'Message #sales',
  draftSubject: 'Re: AI agents for our dispatch team? · two demo slots',
  lookups: [
    'Looked up Nordlicht Logistics: 320 people, three depots, Hamburg',
    'Read their careers page: hiring six dispatchers',
    'Checked the CRM: no earlier contact',
  ],
  mailSnippet: 'We run 40 dispatchers across three depots and spend half the day answering the same carrier emails. Could your agents help?',
  mailSubject: 'AI agents for our dispatch team?',
  morning: 'Morning pipeline: 12 open deals, 2 waiting on a reply from us.',
  replied: 'Replied · lead added to the CRM',
  sub: '4 members · 1 agent · {{address}}',
  tabs: ['Messages', 'Files', 'Board', 'Docs'],
  toast: {
    mail: 'Hannah Becker: AI agents for our dispatch team?',
    ping: 'Nordlicht Logistics answered — demo slots offered',
    pingTitle: 'Sales · Ping',
  },
  verdict: 'A strong lead. Here is the write-up and a reply for your approval.',
}

export const salesBeatsFor = (copy: SalesSceneCopy): Beat[] => [
  { step: 'mail', text: copy.beats.mail },
  { step: 'analysis', text: copy.beats.analysis },
  { step: 'approved', text: copy.beats.approved },
]

export const salesBeats: Beat[] = salesBeatsFor(salesSceneEnglish)

const mailboxAddress = 'sales@unlikeotherai.com'

export function SalesScene({ copy = salesSceneEnglish, ...props }: SceneProps & { copy?: SalesSceneCopy }) {
  const { frame, timeline } = useScene(salesSteps, props, salesBeatsFor(copy))
  const { past, step } = timeline
  const { analysis, toast } = copy
  const looked = past('analysis') ? copy.lookups.length : ['look0', 'look1', 'look2'].filter(past).length - 1
  return (
    <AppWindow
      fading={step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            <Msg from={{ agent: 'sales' }} text={copy.morning} time="08:00" />
            {past('mail') && (
              <Msg from={{ agent: 'sales' }} status={past('analysis') ? undefined : 'analysing'} time="10:14">
                <MailCard
                  address="h.becker@nordlicht-logistics.de"
                  from="Hannah Becker"
                  snippet={copy.mailSnippet}
                  subject={copy.mailSubject}
                  to={mailboxAddress}
                />
                {past('look0') && <Steps current={looked} lines={copy.lookups} />}
              </Msg>
            )}
            {past('analysis') && (
              <Msg from={{ agent: 'sales' }} ping={past('ping')} time="10:16">
                <p>{copy.verdict}</p>
                <Analysis
                  rows={[
                    [analysis.fit, <span className="n-win-fit-score" key="fit"><i /><i /><i /><i /><i className="n-win-fit-off" /> {analysis.fitValue}</span>],
                    [analysis.need, analysis.needValue],
                    [analysis.plan, analysis.planValue],
                    [analysis.next, analysis.nextValue],
                  ]}
                />
                {past('draft') && (
                  <DraftList
                    aim="approve-reply"
                    drafts={[{ subject: copy.draftSubject, to: 'Hannah Becker' }]}
                    sent={past('approved')}
                  />
                )}
                {past('approved') && <Chip tone="ok">{copy.replied}</Chip>}
              </Msg>
            )}
          </>
        ),
        composer: { placeholder: copy.composer },
        sub: copy.sub.replace('{{address}}', mailboxAddress),
        tab: copy.tabs[0] ?? '',
        tabs: copy.tabs,
        title: '# sales',
      }}
      sidebar={workspaceSidebar({ selected: 'uoa/sales' })}
      timeline={timeline}
      toast={past('ping')
        ? { shown: true, text: toast.ping, title: toast.pingTitle }
        : { mail: true, shown: past('mail') && !past('look1'), text: toast.mail, title: mailboxAddress }}
    />
  )
}
