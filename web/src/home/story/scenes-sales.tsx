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
const lookups = [
  'Looked up Nordlicht Logistics: 320 people, three depots, Hamburg',
  'Read their careers page: hiring six dispatchers',
  'Checked the CRM: no earlier contact',
]

export const salesBeats: Beat[] = [
  { step: 'mail', text: 'New email to sales@' },
  { step: 'analysis', text: 'Lead analysed' },
  { step: 'approved', text: 'Reply sent' },
]

export function SalesScene(props: SceneProps) {
  const { frame, timeline } = useScene(salesSteps, props, salesBeats)
  const { past, step } = timeline
  const looked = past('analysis') ? lookups.length : ['look0', 'look1', 'look2'].filter(past).length - 1
  return (
    <AppWindow
      fading={step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            <Msg from={{ agent: 'sales' }} text="Morning pipeline: 12 open deals, 2 waiting on a reply from us." time="08:00" />
            {past('mail') && (
              <Msg from={{ agent: 'sales' }} status={past('analysis') ? undefined : 'analysing'} time="10:14">
                <MailCard
                  address="h.becker@nordlicht-logistics.de"
                  from="Hannah Becker"
                  snippet="We run 40 dispatchers across three depots and spend half the day answering the same carrier emails. Could your agents help?"
                  subject="AI agents for our dispatch team?"
                  to="sales@unlikeotherai.com"
                />
                {past('look0') && <Steps current={looked} lines={lookups} />}
              </Msg>
            )}
            {past('analysis') && (
              <Msg from={{ agent: 'sales' }} ping={past('ping')} time="10:16">
                <p>A strong lead. Here is the write-up and a reply for your approval.</p>
                <Analysis
                  rows={[
                    ['Fit', <span className="n-win-fit-score" key="fit"><i /><i /><i /><i /><i className="n-win-fit-off" /> High</span>],
                    ['Need', 'Carrier email and dispatch scheduling'],
                    ['Plan', 'Nessie Cloud · 40 seats · €120 a month'],
                    ['Next step', 'Demo call this week'],
                  ]}
                />
                {past('draft') && (
                  <DraftList
                    aim="approve-reply"
                    drafts={[{ subject: 'Re: AI agents for our dispatch team? · two demo slots', to: 'Hannah Becker' }]}
                    sent={past('approved')}
                  />
                )}
                {past('approved') && <Chip tone="ok">Replied · lead added to the CRM</Chip>}
              </Msg>
            )}
          </>
        ),
        composer: { placeholder: 'Message #sales' },
        sub: '4 members · 1 agent · sales@unlikeotherai.com',
        tab: 'Messages',
        tabs: ['Messages', 'Files', 'Board', 'Docs'],
        title: '# sales',
      }}
      sidebar={workspaceSidebar({ selected: 'uoa/sales' })}
      timeline={timeline}
      toast={past('ping')
        ? { shown: true, text: 'Nordlicht Logistics answered — demo slots offered', title: 'Sales · Ping' }
        : { mail: true, shown: past('mail') && !past('look1'), text: 'Hannah Becker: AI agents for our dispatch team?', title: 'sales@unlikeotherai.com' }}
    />
  )
}
