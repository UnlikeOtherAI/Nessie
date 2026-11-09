import { useTranslation } from 'react-i18next'

import type { BrowserControlState } from './browser-control-state'

type BrowserControlBarProps = {
  /** The agent's name, or null for the person's own browser. */
  agentName: string | null
  className?: string
  onHandBack: () => void
  /** Present where this face drives: the control connection dropped a gesture. */
  onReconnect?: (() => void) | undefined
  onTake: () => void
  pending: boolean
  state: BrowserControlState
  /** This face holds the controls but its connection stopped; nothing is replayed. */
  stopped?: boolean
}

/**
 * Who is at the controls, and the one button that changes it.
 *
 * Every face of a live browser carries this line — "Ada has control · Take
 * control", "You have control · Hand back" — so a person watching an agent
 * work always has the way to step in within reach, and always knows whether
 * the next thing that happens on the page is theirs or the agent's. While a
 * person holds the controls the agent's own browser actions are refused, and
 * handing back gives it the page again.
 */
export const BrowserControlBar = ({
  agentName, className, onHandBack, onReconnect, onTake, pending, state, stopped = false,
}: BrowserControlBarProps) => {
  const { t } = useTranslation('browserCloud')
  const label = !state.live
    ? t('control.closed')
    : state.controller === 'agent'
      ? t('control.agent', { agent: agentName ?? t('common.agent') })
      : !state.canOperate && state.controller === 'nobody'
        ? t('control.viewOnly')
        : t(`control.${state.controller}`)
  const button = !state.live || !state.canOperate
    ? null
    : state.controller === 'you' && stopped && onReconnect
      ? { label: t('viewer.reconnect'), onSelect: onReconnect, tone: 'primary' }
    : state.controller === 'you'
      ? {
          label: agentName ? t('handoff.handBackTo', { agent: agentName }) : t('viewer.handBack'),
          onSelect: onHandBack,
          tone: 'secondary',
        }
      : {
          hint: agentName ? t('control.takeHint', { agent: agentName }) : undefined,
          label: state.controller === 'youElsewhere' ? t('control.takeHere') : t('viewer.takeControl'),
          onSelect: onTake,
          tone: 'secondary',
        }
  return (
    <div className={['browser-control-bar', className ?? ''].filter(Boolean).join(' ')} data-controller={state.controller}>
      <span aria-hidden="true" className="browser-control-bar-mark" />
      <span aria-live="polite" className="browser-control-bar-label">{label}</span>
      {button ? (
        <button
          className={`admin-button admin-button-${button.tone} admin-button-compact browser-control-bar-action`}
          disabled={pending || (state.controller === 'someone')}
          onClick={(event) => {
            event.stopPropagation()
            button.onSelect()
          }}
          title={'hint' in button ? button.hint : undefined}
          type="button"
        >
          {button.label}
        </button>
      ) : null}
    </div>
  )
}
