import { faSun } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useMemo } from 'react'
import { AppWindow, Chip, Msg, Steps, workspaceSidebar } from './chrome'
import { useStoryCopy } from './copy-context'
import { composerFor, countPast, useScene, type Beat, type SceneProps, type Step } from './engine'
import { BrowserCard, Choice, DayDivider, DraftList, Findings, ResearchCard } from './widgets'

// Two agents that go and find things out: Compliance reads the website, the
// documents and the code against a regulation; the Assistant researches
// grants overnight and has applications ready by morning. Illustrative only.

const dmTabs = ['messages', 'files', 'agent', 'triggers'] as const

// ------------------------------------------------------------ compliance

const pageUrls = ['unlikeotherai.com', 'unlikeotherai.com/privacy', 'eur-lex.europa.eu/eli/reg/2024/1689']
const levels = ['high', 'medium', 'low'] as const
const complianceStepsFor = (ask: string): Step[] => [
  { id: 'idle', ms: 700 },
  { id: 'typing', type: ask },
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

// The scene's milestones; the site words them in the page's own copy.
export const complianceBeats: Beat[] = [
  { step: 'page1', text: 'Reading your website' },
  { step: 'read3', text: 'Docs and code checked' },
  { step: 'report', text: '3 fixes found · saved to Docs' },
]

export function ComplianceScene(props: SceneProps) {
  const { chrome, compliance: copy } = useStoryCopy()
  const steps = useMemo(() => complianceStepsFor(copy.ask), [copy.ask])
  const { frame, timeline } = useScene(steps, props, complianceBeats)
  const { past } = timeline
  const pageAt = Math.max(0, countPast(timeline, 'page', pageUrls.length) - 1)
  const reported = past('report')
  const current = reported ? copy.reading.length : past('read3') ? 3 : countPast(timeline, 'page', pageUrls.length) - 1
  return (
    <AppWindow
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            {past('sent') && <Msg from={{ person: 'alex' }} text={copy.ask} time="14:02" />}
            {past('page0') && (
              <Msg from={{ agent: 'compliance' }} ping={past('ping')} status={reported ? undefined : copy.status} time="14:02">
                {!reported && <BrowserCard title={copy.pageTitles[pageAt] ?? ''} url={pageUrls[pageAt] ?? ''} />}
                <Steps current={current} lines={copy.reading} />
                {reported && (
                  <>
                    <p>{copy.summary}</p>
                    <Findings items={copy.findings.map((text, i) => ({ level: levels[i] ?? 'low', text }))} />
                    <Chip tone="ok">{copy.saved}</Chip>
                  </>
                )}
              </Msg>
            )}
          </>
        ),
        composer: composerFor(timeline, copy.ask, copy.composer),
        sub: copy.sub,
        tab: 'messages',
        tabs: [...dmTabs],
        title: chrome.agentNames.compliance,
      }}
      sidebar={workspaceSidebar({ selected: 'compliance' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: copy.toast, title: copy.toastTitle }}
    />
  )
}

// ---------------------------------------------------------------- grants

// Who each of the five applications goes to; the subjects are the copy's.
const recipients = ['AiF Projekt GmbH', 'DLR Projektträger', 'European Innovation Council', 'TU Berlin', 'Berliner Sparkasse']
const grantsStepsFor = (ask: string): Step[] => [
  { id: 'idle', ms: 600 },
  { id: 'typing', type: ask },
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
  const { chrome, grants: copy } = useStoryCopy()
  const steps = useMemo(() => grantsStepsFor(copy.ask), [copy.ask])
  const { frame, timeline } = useScene(steps, props, grantsBeats)
  const { past } = timeline
  const found = countPast(timeline, 'find', copy.found.length)
  const researching = past('ack') && !past('nextDay')
  const nextDay = past('nextDay')
  const applications = copy.applications.map((subject, i) => ({ subject, to: recipients[i] ?? '' }))
  return (
    <AppWindow
      clock={nextDay
        ? <span className="n-win-clock" key="tue"><FontAwesomeIcon icon={faSun} /> {copy.clock}</span>
        : undefined}
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            {past('sent') && !nextDay && <Msg from={{ person: 'alex' }} text={copy.ask} time="17:40" />}
            {researching && (
              <Msg from={{ agent: 'assistant' }} status={past('write') ? copy.writingStatus : copy.researching} time="17:40">
                <p>{copy.ack}</p>
                <ResearchCard
                  findings={copy.found.slice(0, found)}
                  progress={past('write') ? 100 : found * 28 + 12}
                  question={copy.researchQuestion}
                  sources={past('write') ? 61 : 9 + found * 14}
                />
                {past('write') && <Steps current={2} lines={copy.writing} />}
              </Msg>
            )}
            {nextDay && <DayDivider label={copy.day} />}
            {past('ready') && (
              <Msg from={{ agent: 'assistant' }} ping={past('ping')} time="08:30">
                <p>{copy.ready}</p>
                <DraftList aim="approve-all" drafts={applications} sent={past('approved')} />
                {past('question') && (
                  <>
                    <p>{copy.question}</p>
                    <Choice aim="repeat-yes" chosen={past('yes')} no={copy.no} yes={copy.yes} />
                    {past('yes') && <Chip tone="ok">{copy.trigger}</Chip>}
                  </>
                )}
              </Msg>
            )}
          </>
        ),
        composer: composerFor(timeline, copy.ask, copy.composer),
        sub: copy.sub,
        tab: 'messages',
        tabs: [...dmTabs],
        title: chrome.agentNames.assistant,
      }}
      sidebar={workspaceSidebar({ selected: 'assistant' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: copy.toast, title: copy.toastTitle }}
    />
  )
}
