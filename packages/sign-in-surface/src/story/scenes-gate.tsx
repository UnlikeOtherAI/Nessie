import { useMemo } from 'react'
import { AppWindow, Chip, Handoff, Msg, workspaceSidebar } from './chrome'
import { fillStory, useStoryCopy } from './copy-context'
import { composerFor, countPast, useScene, type Beat, type SceneProps, type Step } from './engine'
import { ApprovalCard, Board, ResearchCard, Terminal, TicketList, type Ticket } from './widgets'

// One sentence from the CEO becomes a shipped release: the Researcher digs
// in, the PM writes tickets into the Main Board and asks for approval, the
// CTO builds them one by one, the Tester runs the app on a real Mac and the
// release waits for the CEO. Split in two scenes, one per scroll block.

const channelTabs = ['messages', 'files', 'board', 'docs'] as const
const ticketKeys = ['GATE-1', 'GATE-2', 'GATE-3', 'GATE-4', 'GATE-5']

/** The five tickets, in the backlog column, titled in the copy's language. */
const backlogFor = (titles: string[]): Ticket[] =>
  ticketKeys.map((key, i) => ({ column: 0, key, title: titles[i] ?? '' }))

// ------------------------------------------------------------------ plan

const planStepsFor = (ask: string): Step[] => [
  { id: 'idle', ms: 600 },
  { id: 'typing', type: ask },
  { id: 'send', ms: 500, aim: 'send' },
  { id: 'sent', ms: 700, aim: 'send', click: true },
  { id: 'find0', ms: 1000 },
  { id: 'find1', ms: 1000 },
  { id: 'found', ms: 1000 },
  { id: 'ticket0', ms: 450 },
  { id: 'ticket1', ms: 450 },
  { id: 'ticket2', ms: 450 },
  { id: 'ticket3', ms: 450 },
  { id: 'ticket4', ms: 800 },
  { id: 'plan', ms: 1000 },
  { id: 'toApprove', ms: 700, aim: 'approve-plan' },
  { id: 'approved', ms: 900, aim: 'approve-plan', click: true },
  { id: 'toBoard', ms: 700, aim: 'tab-board' },
  { id: 'board', ms: 1200, aim: 'tab-board', click: true },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3400, still: true },
  { id: 'reset', ms: 600 },
]

// The scene's milestones; the site words them in the page's own copy.
export const gatePlanBeats: Beat[] = [
  { step: 'found', text: 'Research done' },
  { step: 'plan', text: '5 tickets in the Main Board' },
  { step: 'approved', text: 'Plan approved' },
]

export function GatePlanScene(props: SceneProps) {
  const { gate } = useStoryCopy()
  const copy = gate.plan
  const steps = useMemo(() => planStepsFor(copy.ask), [copy.ask])
  const { frame, timeline } = useScene(steps, props, gatePlanBeats)
  const { past } = timeline
  const onBoard = past('board')
  const backlog = backlogFor(gate.tickets)
  const tickets = backlog.slice(0, countPast(timeline, 'ticket', backlog.length))
  return (
    <AppWindow
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: onBoard
          ? <Board tickets={backlog.map((t, i) => (i === 0 ? { ...t, owner: 'cto' } : t))} />
          : (
            <>
              {past('sent') && <Msg from={{ person: 'alex' }} text={copy.ask} time="09:02" />}
              {past('find0') && (
                <Msg from={{ agent: 'researcher' }} status={past('found') ? undefined : copy.researching} time="09:02">
                  <ResearchCard
                    findings={copy.findings.slice(0, countPast(timeline, 'find', copy.findings.length))}
                    progress={past('found') ? 100 : 40 + countPast(timeline, 'find', 2) * 20}
                    question={copy.researchQuestion}
                    sources={past('found') ? 37 : 12}
                  />
                </Msg>
              )}
              {past('found') && <Handoff from="researcher" to="pm" what={copy.handoff} />}
              {past('ticket0') && (
                <Msg from={{ agent: 'pm' }} time="09:20">
                  <p>{fillStory(tickets.length === 1 ? copy.wroteOne : copy.wroteOther, { count: tickets.length })}</p>
                  <TicketList tickets={tickets} />
                  {past('plan') && (
                    <ApprovalCard
                      aim="approve-plan"
                      approved={past('approved')}
                      approver="Alex"
                      detail={copy.approvalDetail}
                      title={copy.approvalTitle}
                    />
                  )}
                </Msg>
              )}
            </>
          ),
        composer: onBoard ? undefined : composerFor(timeline, copy.ask, gate.composer),
        sub: gate.sub,
        tab: onBoard ? 'board' : 'messages',
        tabs: [...channelTabs],
        title: '# general',
      }}
      sidebar={workspaceSidebar({ selected: 'gate/general' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: copy.toast, title: copy.toastTitle }}
    />
  )
}

// ----------------------------------------------------------------- build

// Each step moves the board on: GATE-n advances one column per step,
// starting one step after the ticket before it.
const buildSteps: Step[] = [
  { id: 'board', ms: 1000 },
  ...Array.from({ length: 8 }, (_, i): Step => ({ id: `tick${i}`, ms: 700 })),
  { id: 'toChat', ms: 700, aim: 'tab-messages' },
  { id: 'chat', ms: 700, aim: 'tab-messages', click: true },
  { id: 'test0', ms: 900 },
  { id: 'test1', ms: 900 },
  { id: 'test2', ms: 900 },
  { id: 'test3', ms: 900 },
  { id: 'build', ms: 1100 },
  { id: 'toApprove', ms: 700, aim: 'approve-release' },
  { id: 'approved', ms: 900, aim: 'approve-release', click: true },
  { id: 'released', ms: 1000 },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3400, still: true },
  { id: 'reset', ms: 600 },
]

function boardAt(backlog: Ticket[], ticks: number): Ticket[] {
  return backlog.map((ticket, i) => {
    const column = Math.max(0, Math.min(3, ticks - i))
    return { ...ticket, column, owner: column === 2 ? 'tester' : column > 0 ? 'cto' : undefined }
  })
}

export const gateBuildBeats: Beat[] = [
  { step: 'toChat', text: 'All 5 tickets built' },
  { step: 'build', text: 'Tests passed on a real Mac' },
  { step: 'released', text: 'Released 1.0.0' },
]

export function GateBuildScene(props: SceneProps) {
  const { gate } = useStoryCopy()
  const copy = gate.build
  const { frame, timeline } = useScene(buildSteps, props, gateBuildBeats)
  const { past } = timeline
  const inChat = past('chat')
  const ticks = countPast(timeline, 'tick', 8)
  const tested = past('build') ? copy.testLines.length : countPast(timeline, 'test', copy.testLines.length) - 1
  return (
    <AppWindow
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: inChat
          ? (
            <>
              <Msg from={{ agent: 'cto' }} text={copy.handoff} time="15:40" />
              {past('test0') && (
                <Msg from={{ agent: 'tester' }} status={past('build') ? undefined : copy.testing} time="15:41">
                  <Terminal current={tested} lines={copy.testLines} machine={copy.machine} />
                </Msg>
              )}
              {past('build') && (
                <Msg from={{ agent: 'cto' }} ping={past('ping')} time="15:52">
                  <ApprovalCard
                    aim="approve-release"
                    approved={past('approved')}
                    approver="Alex"
                    detail={copy.releaseDetail}
                    title={copy.releaseTitle}
                  />
                  {past('released') && <Chip>{copy.released}</Chip>}
                </Msg>
              )}
            </>
          )
          : <Board tickets={boardAt(backlogFor(gate.tickets), ticks)} />,
        composer: inChat ? { placeholder: gate.composer } : undefined,
        sub: gate.sub,
        tab: inChat ? 'messages' : 'board',
        tabs: [...channelTabs],
        title: '# general',
      }}
      sidebar={workspaceSidebar({ selected: 'gate/general' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: copy.toast, title: copy.toastTitle }}
    />
  )
}
