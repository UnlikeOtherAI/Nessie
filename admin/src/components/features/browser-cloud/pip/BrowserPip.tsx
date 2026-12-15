import './browser-pip.css'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useBrowserControl, useCloudBrowserSession } from '../../../../facades/browser-cloud/hooks'
import { useBrowserFloat } from '../../../../providers/BrowserFloatContext'
import { OverlayCard } from '../../../overlays/OverlayCard'
import { Icon } from '../../../primitives/icons'
import { BrowserControlBar } from '../BrowserControlBar'
import { browserControlState, isLiveBrowserSession } from '../browser-control-state'
import { useBrowserCanvas } from '../useBrowserCanvas'
import { BrowserWindowLights } from './BrowserWindowLights'
import { useBrowserNames } from './useBrowserNames'
import {
  readBrowserPipPreference,
  writeBrowserPipPreference,
  type BrowserPipPreference,
} from './browser-pip-preference'

type Face = 'card' | 'pill'

type BrowserPipProps = {
  /** The agent's name; null for the person's own browser. */
  agentName: string | null
  onOpen: () => void
  /** Every face has played out after `present` went false. */
  onGone: () => void
  /** Absent where there is no window to pop out into. */
  onPopOut?: (() => void) | undefined
  onTakeControl: () => void
  /**
   * Whether the miniature belongs on screen at all: false once the browser
   * has closed, or while the browser is in view somewhere larger — the
   * column, full screen, or a window of its own.
   */
  present: boolean
  sessionId: string
}

/**
 * The browser an agent is using, in the corner of the conversation.
 *
 * It is the agent's live browser at thumbnail size, with the one line a
 * watcher needs under it — who has control, and Take control. Pressing the
 * picture opens the Browser column. The dot in its corner unfolds into the
 * window's lights: close (until the agent opens another browser), minimise
 * (into a pill that keeps the same line), and a window of its own.
 *
 * It is a card in the overlay family: it arrives beside the work rather than
 * over it, owns no Back and never takes focus.
 */
export const BrowserPip = ({
  agentName, onGone, onOpen, onPopOut, onTakeControl, present, sessionId,
}: BrowserPipProps) => {
  const { t } = useTranslation('browserCloud')
  const { preload: preloadWindow } = useBrowserFloat()
  const [preference, setPreference] = useState<BrowserPipPreference>(() => readBrowserPipPreference(sessionId))
  const target: Face | null = !present ? null : preference === 'shown' ? 'card' : preference === 'minimised' ? 'pill' : null
  const [mounted, setMounted] = useState<Record<Face, boolean>>({ card: target === 'card', pill: target === 'pill' })
  if (target !== null && !mounted[target]) setMounted({ ...mounted, [target]: true })

  const session = useCloudBrowserSession(sessionId)
  const live = isLiveBrowserSession(session.data)
  // Only the card shows the picture. A pill, or a miniature that is playing
  // out, holds no socket open.
  const canvas = useBrowserCanvas(sessionId, { live: live && target === 'card', mode: 'watch' })
  // The miniature holds no claim of its own, so controls that are this
  // person's are simply theirs here: it says so and offers Hand back, which
  // ends the claim wherever it was taken.
  const control = useBrowserControl(sessionId)
  const state = browserControlState(session.data, { controlling: true })
  const direct = session.data?.agentId === null || (session.data === undefined && agentName === null)
  const agent = direct ? null : session.data?.agentName ?? agentName ?? t('common.agent')
  const names = useBrowserNames(agent)
  const portrait = canvas.viewport !== null && canvas.viewport.height > canvas.viewport.width

  const choose = (next: BrowserPipPreference): void => {
    writeBrowserPipPreference(sessionId, next)
    setPreference(next)
  }
  const settle = (face: Face): void => setMounted((current) => ({ ...current, [face]: false }))
  // Gone means the last face has finished playing out, not merely that the
  // browser closed: the owner unmounts this only once nothing is moving.
  const onGoneRef = useRef(onGone)
  onGoneRef.current = onGone
  const gone = !present && !mounted.card && !mounted.pill
  useEffect(() => {
    if (gone) onGoneRef.current()
  }, [gone])
  const bar = (
    <BrowserControlBar
      agentName={agent}
      className="browser-pip-bar"
      onHandBack={control.handBack}
      onTake={onTakeControl}
      pending={control.pending}
      state={state}
    />
  )

  return (
    <div className="browser-pip-dock">
      {mounted.card ? (
        <OverlayCard className="browser-pip-face" onClosed={() => settle('card')} open={target === 'card'}>
          <section aria-label={names.title} className="browser-pip">
            <button
              aria-label={names.open}
              className="browser-pip-picture"
              onClick={onOpen}
              type="button"
            >
              {canvas.picture ? (
                <img
                  alt=""
                  className={portrait ? 'browser-pip-image browser-pip-image--contain' : 'browser-pip-image'}
                  draggable={false}
                  src={canvas.picture}
                />
              ) : (
                <span className="browser-pip-waiting">{t('pip.waiting')}</span>
              )}
              <span aria-hidden="true" className="browser-pip-expand"><Icon name="expand" size="sm" /></span>
            </button>
            <BrowserWindowLights
              onClose={() => choose('closed')}
              onMinimise={() => choose('minimised')}
              onPopOut={onPopOut}
              onReach={onPopOut ? preloadWindow : undefined}
            />
            {bar}
          </section>
        </OverlayCard>
      ) : null}
      {mounted.pill ? (
        <OverlayCard className="browser-pip-face" onClosed={() => settle('pill')} open={target === 'pill'}>
          <button
            aria-label={names.restore}
            className="browser-pip-pill"
            data-controller={state.controller}
            onClick={() => choose('shown')}
            type="button"
          >
            <span aria-hidden="true" className="browser-control-bar-mark" />
            <span className="browser-pip-pill-label">{names.title}</span>
            <Icon name="chevronUp" size="xs" />
          </button>
        </OverlayCard>
      ) : null}
    </div>
  )
}
