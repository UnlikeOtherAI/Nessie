import { AppWindow, Chip, Handoff, Msg, workspaceSidebar } from './chrome'
import { composerFor, countPast, useScene, type Beat, type SceneProps, type Step } from './engine'
import { ApprovalCard, Board, ResearchCard, Terminal, TicketList, type Ticket } from './widgets'

// One sentence from the CEO becomes a shipped release: the Researcher digs
// in, the PM writes tickets into the Main Board and asks for approval, the
// CTO builds them one by one, the Tester runs the app on a real Mac and the
// release waits for the CEO. Split in two scenes, one per scroll block.

const channelTabs = ['Messages', 'Files', 'Board', 'Docs']
const gateAsk = '@Researcher @PM we need our house gates to open automatically from the car’s infotainment as we drive in.'
const backlog: Ticket[] = [
  { column: 0, key: 'GATE-1', title: 'Driveway geofence' },
  { column: 0, key: 'GATE-2', title: 'Gate controller bridge' },
  { column: 0, key: 'GATE-3', title: 'In-car gate screen' },
  { column: 0, key: 'GATE-4', title: 'Pair car and gate' },
  { column: 0, key: 'GATE-5', title: 'Head unit test' },
]

// ------------------------------------------------------------------ plan

const planSteps: Step[] = [
  { id: 'idle', ms: 600 },
  { id: 'typing', type: gateAsk },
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
  { id: 'toBoard', ms: 700, aim: 'tab-Board' },
  { id: 'board', ms: 1200, aim: 'tab-Board', click: true },
  { id: 'ping', ms: 1200 },
  { id: 'done', ms: 3400, still: true },
  { id: 'reset', ms: 600 },
]
const findings = [
  'Came, Nice and FAAC controllers can all be driven over a Wi-Fi module',
  'Android Automotive allows a one-tap action when the car enters a geofence',
]

export const gatePlanBeats: Beat[] = [
  { step: 'found', text: 'Research done' },
  { step: 'plan', text: '5 tickets in the Main Board' },
  { step: 'approved', text: 'Plan approved' },
]

export function GatePlanScene(props: SceneProps) {
  const { frame, timeline } = useScene(planSteps, props, gatePlanBeats)
  const { past } = timeline
  const onBoard = past('board')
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
              {past('sent') && <Msg from={{ person: 'alex' }} text={gateAsk} time="09:02" />}
              {past('find0') && (
                <Msg from={{ agent: 'researcher' }} status={past('found') ? undefined : 'researching'} time="09:02">
                  <ResearchCard
                    findings={findings.slice(0, countPast(timeline, 'find', findings.length))}
                    progress={past('found') ? 100 : 40 + countPast(timeline, 'find', 2) * 20}
                    question="Which gate systems are most common, and how can a car open them?"
                    sources={past('found') ? 37 : 12}
                  />
                </Msg>
              )}
              {past('found') && <Handoff from="researcher" to="pm" what="write the tickets" />}
              {past('ticket0') && (
                <Msg from={{ agent: 'pm' }} time="09:20">
                  <p>Wrote {tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'} into the Main Board.</p>
                  <TicketList tickets={tickets} />
                  {past('plan') && (
                    <ApprovalCard
                      aim="approve-plan"
                      approved={past('approved')}
                      approver="Alex"
                      detail="Five tickets, about two weeks. The CTO builds, the Tester checks on a real Mac."
                      title="Plan for approval"
                    />
                  )}
                </Msg>
              )}
            </>
          ),
        composer: onBoard ? undefined : composerFor(timeline, gateAsk, 'Message #general'),
        sub: 'Smart Gate · 3 members · 4 agents',
        tab: onBoard ? 'Board' : 'Messages',
        tabs: channelTabs,
        title: '# general',
      }}
      sidebar={workspaceSidebar({ selected: 'gate/general' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: 'Plan approved — 5 tickets in the Main Board', title: 'PM · Ping' }}
    />
  )
}

// ----------------------------------------------------------------- build

// Each step moves the board on: GATE-n advances one column per step,
// starting one step after the ticket before it.
const buildSteps: Step[] = [
  { id: 'board', ms: 1000 },
  ...Array.from({ length: 8 }, (_, i): Step => ({ id: `tick${i}`, ms: 700 })),
  { id: 'toChat', ms: 700, aim: 'tab-Messages' },
  { id: 'chat', ms: 700, aim: 'tab-Messages', click: true },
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
const testLines = [
  'Connected to Office Mac · macOS 15',
  'Started the Android Automotive emulator',
  'Installed Smart Gate 1.0.0 (build 42)',
  'Ran 18 UI tests · the gate opened in 1.4 s',
]

function boardAt(ticks: number): Ticket[] {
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
  const { frame, timeline } = useScene(buildSteps, props, gateBuildBeats)
  const { past } = timeline
  const inChat = past('chat')
  const ticks = countPast(timeline, 'tick', 8)
  const tested = past('build') ? testLines.length : countPast(timeline, 'test', testLines.length) - 1
  return (
    <AppWindow
      fading={timeline.step.id === 'reset'}
      frame={frame}
      main={{
        body: inChat
          ? (
            <>
              <Msg from={{ agent: 'cto' }} text="All five tickets are done. Handing GATE-5 to the Tester." time="15:40" />
              {past('test0') && (
                <Msg from={{ agent: 'tester' }} status={past('build') ? undefined : 'testing'} time="15:41">
                  <Terminal current={tested} lines={testLines} machine="Office Mac · Android emulator" />
                </Msg>
              )}
              {past('build') && (
                <Msg from={{ agent: 'cto' }} ping={past('ping')} time="15:52">
                  <ApprovalCard
                    aim="approve-release"
                    approved={past('approved')}
                    approver="Alex"
                    detail="Smart Gate 1.0.0 passed every test on the Mac. Release it to the Play Store?"
                    title="Release for approval"
                  />
                  {past('released') && <Chip>Released 1.0.0 to the Play Store</Chip>}
                </Msg>
              )}
            </>
          )
          : <Board tickets={boardAt(ticks)} />,
        composer: inChat ? { placeholder: 'Message #general' } : undefined,
        sub: 'Smart Gate · 3 members · 4 agents',
        tab: inChat ? 'Messages' : 'Board',
        tabs: channelTabs,
        title: '# general',
      }}
      sidebar={workspaceSidebar({ selected: 'gate/general' })}
      timeline={timeline}
      toast={{ shown: past('ping'), text: 'Smart Gate 1.0.0 is live', title: 'CTO · Ping' }}
    />
  )
}
