import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useMemo } from 'react'
import { AgentTile, AppWindow, Chip, Msg, Steps, workspaceSidebar } from './chrome'
import { useStoryCopy } from './copy-context'
import { useScene, type SceneProps, type Step } from './engine'

// The hero: the CTO's DM opens in the sidebar, a new conversation is started,
// a request is typed and sent, the agent works through its steps and pings.

const stepsFor = (request: string): Step[] => [
  { id: 'idle', ms: 1000 },
  { id: 'toCto', ms: 800, aim: 'cto-chevron' },
  { id: 'openCto', ms: 1100, aim: 'cto-chevron', click: true },
  { id: 'toNew', ms: 800, aim: 'new-convo' },
  { id: 'newConvo', ms: 700, aim: 'new-convo', click: true },
  { id: 'typing', type: request },
  { id: 'toSend', ms: 600, aim: 'send' },
  { id: 'sent', ms: 900, aim: 'send', click: true },
  { id: 'work0', ms: 1200 },
  { id: 'work1', ms: 1300 },
  { id: 'work2', ms: 1300 },
  { id: 'work3', ms: 1100 },
  { id: 'ping', ms: 1400 },
  { id: 'done', ms: 3600, still: true },
  { id: 'reset', ms: 700 },
]

export function CtoScene(props: SceneProps) {
  const { chrome, cto: demo } = useStoryCopy()
  const steps = useMemo(() => stepsFor(demo.request), [demo.request])
  const { frame, timeline } = useScene(steps, props)
  const { past, step, typed } = timeline

  const open = past('openCto')
  const inConvo = past('newConvo')
  const sent = past('sent')
  const working = past('work0') && !past('ping')
  const pinged = past('ping')
  const workIndex = pinged ? demo.work.length : past('work0') ? timeline.index - steps.findIndex((s) => s.id === 'work0') : -1
  const typing = inConvo && !sent

  const conversations = (
    <div className={open ? 'n-win-convos n-win-convos-open' : 'n-win-convos'}>
      <div className="n-win-convos-inner">
        <div className={typing ? 'n-win-convo n-win-convo-new n-win-convo-on' : 'n-win-convo n-win-convo-new'} data-aim="new-convo">
          <FontAwesomeIcon icon={faPlus} /> {demo.newConversation}
        </div>
        <div className={sent ? 'n-win-fold n-win-fold-open' : 'n-win-fold'}>
          <div>
            <div className="n-win-convo n-win-convo-on">
              <span className="n-win-convo-text">{demo.request}</span>
              {working && <span className="n-win-busy" />}
              {pinged && <span className="n-win-unread" />}
            </div>
          </div>
        </div>
        {demo.history.map((title) => (
          <div className="n-win-convo" key={title}>
            <span className="n-win-convo-text">{title}</span>
          </div>
        ))}
        <div className="n-win-convo n-win-convo-more">{demo.loadMore}</div>
      </div>
    </div>
  )

  return (
    <AppWindow
      fading={step.id === 'reset'}
      frame={frame}
      main={{
        body: (
          <>
            {typing && (
              <div className="n-win-empty">
                <AgentTile agent="cto" large />
                <strong>{demo.newConversationWith}</strong>
                <span>{demo.hint}</span>
              </div>
            )}
            {sent && <Msg from={{ person: 'alex' }} text={demo.request} time="10:42" />}
            {past('work0') && (
              <Msg from={{ agent: 'cto' }} ping={pinged} status={working ? demo.status : undefined} time="10:42">
                <Steps current={workIndex} lines={demo.work} />
                {pinged && (
                  <div className="n-win-rise">
                    <p>{demo.reply}</p>
                    <Chip>{demo.action}</Chip>
                  </div>
                )}
              </Msg>
            )}
          </>
        ),
        composer: {
          focus: typing,
          placeholder: demo.composer,
          ready: typing && typed >= demo.request.length,
          text: typing ? demo.request.slice(0, typed) : undefined,
        },
        sub: inConvo ? (sent ? demo.request : demo.newConversation) : undefined,
        tab: 'messages',
        tabs: ['messages', 'files', 'agent', 'triggers'],
        title: chrome.agentNames.cto,
      }}
      mainShown={inConvo}
      sidebar={workspaceSidebar({ ctoChildren: conversations, ctoOpen: open, selected: 'cto' })}
      timeline={timeline}
      toast={{ shown: pinged, text: demo.toast, title: demo.toastTitle }}
    />
  )
}
