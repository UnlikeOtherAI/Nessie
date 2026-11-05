import { AppWindow, Chip, Msg, Steps, workspaceSidebar } from './chrome'
import { fillStory, useStoryCopy } from './copy-context'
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

// The scene's milestones; the site words them in the page's own copy.
export const salesBeats: Beat[] = [
  { step: 'mail', text: 'New email to sales@' },
  { step: 'analysis', text: 'Lead analysed' },
  { step: 'approved', text: 'Reply sent' },
]

const mailboxAddress = 'sales@unlikeotherai.com'
const channelTabs = ['messages', 'files', 'board', 'docs'] as const

export function SalesScene(props: SceneProps) {
  const copy = useStoryCopy().sales
  const { frame, timeline } = useScene(salesSteps, props, salesBeats)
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
              <Msg from={{ agent: 'sales' }} status={past('analysis') ? undefined : copy.status} time="10:14">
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
        sub: fillStory(copy.sub, { address: mailboxAddress }),
        tab: 'messages',
        tabs: [...channelTabs],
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
