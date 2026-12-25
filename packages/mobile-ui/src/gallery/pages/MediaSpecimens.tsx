import { useState } from 'react'
import { NessieMediaPlayer } from '../../containers/NessieMediaPlayer'
import type {
  NessieMediaAction, NessieMediaKind, NessieMediaLabels, NessieMediaState,
} from '../../containers/NessieMediaPlayer'

/** The words a host passes to the player. */
const labels: NessieMediaLabels = {
  play: 'Play',
  pause: 'Pause',
  position: 'Position',
  positionOf: '%1$s of %2$s',
  speed: 'Speed',
  mute: 'Mute',
  unmute: 'Unmute',
  fullScreen: 'Full screen',
  exitFullScreen: 'Leave full screen',
}

function answered(state: NessieMediaState, action: NessieMediaAction): NessieMediaState {
  switch (action.type) {
    case 'play': return { ...state, phase: 'ready', isPlaying: true }
    case 'pause': return { ...state, isPlaying: false }
    case 'retry': return { ...state, phase: 'loading' }
    case 'seek': return { ...state, position: action.position }
    case 'speed': return { ...state, speed: action.speed }
    case 'mute': return { ...state, isMuted: action.muted }
    case 'fullScreen': return { ...state, isFullScreen: action.full }
  }
}

/** Answers the controls without a player, so each state can be tried here. */
export function MediaSpecimen(props: { title: string; kind: NessieMediaKind; start: NessieMediaState }) {
  const [state, setState] = useState(props.start)
  return (
    <NessieMediaPlayer
      title={props.title}
      kind={props.kind}
      state={state}
      labels={labels}
      onAction={(action) => setState((current) => answered(current, action))}
    />
  )
}
