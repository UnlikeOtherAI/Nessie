import { faSun } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { AppWindow, Chip, Msg, Steps, workspaceSidebar } from './chrome'
import { composerFor, countPast, useScene, type Beat, type SceneProps, type Step } from './engine'
import { BrowserCard, Choice, DayDivider, DraftList, Findings, ResearchCard } from './widgets'

// Two agents that go and find things out: Compliance reads the website, the
// documents and the code against a regulation; the Assistant researches
// grants overnight and has applications ready by morning. Illustrative only.

const dmTabs = ['Messages', 'Files', 'Agent', 'Triggers']

// ------------------------------------------------------------ compliance

const complianceAsk = 'Are we compliant with the EU AI Act? Check our website, the docs and the code.'
const pages = [
  { title: 'Nessie — AI employees for your team', url: 'unlikeotherai.com' },
  { title: 'Privacy and AI disclosure', url: 'unlikeotherai.com/privacy' },
  { title: 'Regulation (EU) 2024/1689 — transparency obligations', url: 'eur-lex.europa.eu/eli/reg/2024/1689' },
]
const reading = [
  'Read 23 pages on unlikeotherai.com',
  'Read the AI Act’s transparency rules',
  'Read 14 documents in Docs',
  'Scanned 1,284 files in the nessie repository',
]
const complianceSteps: Step[] = [
  { id: 'idle', ms: 700 },
  { id: 'typing', type: complianceAsk },
  { id: 'send', ms: 500, aim: 'send' },
  { id: 'sent', ms: 700, aim: 'send', click: true },
  { id: 'page0', ms: 1500 },
  { id: 'page1', ms: 1400 },
  { id: 'page2', ms: 1500 },
  { id: 'read3', ms: 1300 },
  { id: 'report', ms: 1500 },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3600, still: true },
  { id: 'reset', ms: 600 },
]

export const complianceBeats: Beat[] = [
  { step: 'page1', text: 'Reading your website' },
  { step: 'read3', text: 'Docs and code checked' },
  { step: 'report', text: '3 fixes found · saved to Docs' },
]

export function ComplianceScene(props: SceneProps) {
  const { frame, timeline } = useScene(complianceSteps, props, complianceBeats)
  const { past } = timeline
  const page = pages[Math.max(0, countPast(timeline, 'page', pages.length) - 1)]
  const reported = past('report')
  const current = reported ? reading.length : past('read3') ? 3 : countPast(timeline, 'page', pages.length) - 1
  return (
    <AppWindow
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            {past('sent') && <Msg from={{ person: 'alex' }} text={complianceAsk} time="14:02" />}
            {past('page0') && (
              <Msg from={{ agent: 'compliance' }} ping={past('ping')} status={reported ? undefined : 'reviewing'} time="14:02">
                {!reported && page && <BrowserCard title={page.title} url={page.url} />}
                <Steps current={current} lines={reading} />
                {reported && (
                  <>
                    <p>Mostly there. Three things to fix, most important first:</p>
                    <Findings
                      items={[
                        { level: 'High', text: 'Say clearly when a customer email was written by an agent' },
                        { level: 'Medium', text: 'Record which model and data each agent uses' },
                        { level: 'Low', text: 'Add an AI notice to the website chat' },
                      ]}
                    />
                    <Chip tone="ok">Saved to Docs · AI Act review</Chip>
                  </>
                )}
              </Msg>
            )}
          </>
        ),
        composer: composerFor(timeline, complianceAsk, 'Message Compliance'),
        sub: 'Policies, contracts and regulation',
        tab: 'Messages',
        tabs: dmTabs,
        title: 'Compliance',
      }}
      sidebar={workspaceSidebar({ selected: 'compliance' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: 'AI Act review done — 3 recommendations', title: 'Compliance · Ping' }}
    />
  )
}

// ---------------------------------------------------------------- grants

const grantsAsk = 'Are there any grants in Germany we could tap into?'
const grants = [
  'ZIM — Central Innovation Programme for SMEs',
  'KMU-innovativ: information and communication technologies',
  'EIC Accelerator — Horizon Europe',
]
const applications = [
  { subject: 'ZIM cooperation project · application', to: 'AiF Projekt GmbH' },
  { subject: 'KMU-innovativ outline · Smart Gate', to: 'DLR Projektträger' },
  { subject: 'EIC Accelerator short application', to: 'European Innovation Council' },
  { subject: 'Letter of intent · research partner', to: 'TU Berlin' },
  { subject: 'Co-financing confirmation request', to: 'Berliner Sparkasse' },
]
const grantsSteps: Step[] = [
  { id: 'idle', ms: 600 },
  { id: 'typing', type: grantsAsk },
  { id: 'send', ms: 500, aim: 'send' },
  { id: 'sent', ms: 700, aim: 'send', click: true },
  { id: 'ack', ms: 1000 },
  { id: 'find0', ms: 900 },
  { id: 'find1', ms: 900 },
  { id: 'find2', ms: 900 },
  { id: 'write', ms: 1500 },
  { id: 'nextDay', ms: 1200 },
  { id: 'ready', ms: 1300 },
  { id: 'toApprove', ms: 700, aim: 'approve-all' },
  { id: 'approved', ms: 1000, aim: 'approve-all', click: true },
  { id: 'question', ms: 1200 },
  { id: 'toYes', ms: 700, aim: 'repeat-yes' },
  { id: 'yes', ms: 900, aim: 'repeat-yes', click: true },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3400, still: true },
  { id: 'reset', ms: 600 },
]

export const grantsBeats: Beat[] = [
  { step: 'write', text: '3 grants found' },
  { step: 'ready', text: '5 applications ready' },
  { step: 'yes', text: 'Checks again every 2 weeks' },
]

export function GrantsScene(props: SceneProps) {
  const { frame, timeline } = useScene(grantsSteps, props, grantsBeats)
  const { past } = timeline
  const found = countPast(timeline, 'find', grants.length)
  const researching = past('ack') && !past('nextDay')
  const nextDay = past('nextDay')
  return (
    <AppWindow
      clock={nextDay
        ? <span className="n-win-clock" key="tue"><FontAwesomeIcon icon={faSun} /> Tue 08:30</span>
        : undefined}
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            {past('sent') && !nextDay && <Msg from={{ person: 'alex' }} text={grantsAsk} time="17:40" />}
            {researching && (
              <Msg from={{ agent: 'assistant' }} status={past('write') ? 'writing applications' : 'researching'} time="17:40">
                <p>No worries — I’ll dig into it and let you know.</p>
                <ResearchCard
                  findings={grants.slice(0, found)}
                  progress={past('write') ? 100 : found * 28 + 12}
                  question="Grants for an AI software company in Germany, and how to win the best fits"
                  sources={past('write') ? 61 : 9 + found * 14}
                />
                {past('write') && (
                  <Steps
                    current={2}
                    lines={['Read the funding rules for the top three', 'Pulled the roadmap and budget from Docs', 'Writing five applications']}
                  />
                )}
              </Msg>
            )}
            {nextDay && <DayDivider label="Tuesday" />}
            {past('ready') && (
              <Msg from={{ agent: 'assistant' }} ping={past('ping')} time="08:30">
                <p>Five applications are ready, written from the project docs. Approve them and I’ll send them.</p>
                <DraftList aim="approve-all" drafts={applications} sent={past('approved')} />
                {past('question') && (
                  <>
                    <p>Should I look for new grants every two weeks?</p>
                    <Choice aim="repeat-yes" chosen={past('yes')} no="Not now" yes="Yes, every two weeks" />
                    {past('yes') && <Chip tone="ok">Trigger created · every second Monday, 08:00</Chip>}
                  </>
                )}
              </Msg>
            )}
          </>
        ),
        composer: composerFor(timeline, grantsAsk, 'Message Assistant'),
        sub: 'Your personal assistant',
        tab: 'Messages',
        tabs: dmTabs,
        title: 'Assistant',
      }}
      sidebar={workspaceSidebar({ selected: 'assistant' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: '5 applications sent — I’ll check again in two weeks', title: 'Assistant · Ping' }}
    />
  )
}
