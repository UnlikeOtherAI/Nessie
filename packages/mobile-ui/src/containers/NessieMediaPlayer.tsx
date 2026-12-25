import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ActivityIndicator, Image, Modal, PanResponder, SafeAreaView, View } from 'react-native'
import type { ImageSourcePropType } from 'react-native'
import { NessieIconButton } from '../actions/NessieButton'
import { NessieMenu } from '../actions/NessieMenu'
import { NessieErrorState } from '../states/NessieStates'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { useNessiePalette, useNessieStrings } from '../theme/theme'
import { radius, size, space } from '../theme/tokens.generated'
import {
  mediaFraction, mediaPosition, mediaPositionAt, mediaSpeedText, mediaSpeeds, mediaStep, mediaTime,
} from './mediaRules'

export type NessieMediaKind = 'audio' | 'video'

/** Where a recording stands. The host reads it from its player and passes it in. Times are seconds. */
export type NessieMediaState = {
  /** `idle` has nothing loaded: play asks the host for it. */
  phase: 'idle' | 'loading' | 'ready' | 'failed'
  /** What went wrong, in the person's language, when the phase is `failed`. */
  message?: string
  isPlaying?: boolean
  position?: number
  /** 0 while it is not known. */
  length?: number
  speed?: number
  isMuted?: boolean
  isFullScreen?: boolean
  /** Width over height of the picture, once known. */
  aspectRatio?: number
}

/** What a person asked of the player. The host does it and passes the new state back. */
export type NessieMediaAction =
  | { type: 'play' | 'pause' | 'retry' }
  | { type: 'seek'; position: number }
  | { type: 'speed'; speed: number }
  | { type: 'mute'; muted: boolean }
  | { type: 'fullScreen'; full: boolean }

/** The host's words. In `positionOf`, `%1$s` is the position and `%2$s` the length. */
export type NessieMediaLabels = Record<
  'play' | 'pause' | 'position' | 'positionOf' | 'speed' | 'mute' | 'unmute' | 'fullScreen' | 'exitFullScreen',
  string
>

type Props = {
  title: string
  kind: NessieMediaKind
  state: NessieMediaState
  labels: NessieMediaLabels
  onAction: (action: NessieMediaAction) => void
  /** The host's own picture of a video. React Native has no player of its own to draw one. */
  picture?: ReactNode
  /** Stands in until a video is loaded. */
  poster?: ImageSourcePropType
}

const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const

/**
 * A recording that plays where it stands: a voice note, a call, a video. The host owns the player, its
 * bytes and who may read them; this draws the picture and the controls.
 */
export function NessieMediaPlayer(props: Props) {
  const { title, kind, state, labels, onAction, picture } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  if (state.phase === 'failed') {
    return (
      <View style={{ gap: space.s4 }}>
        <Name title={title} />
        <NessieErrorState message={state.message ?? ''} layout="inline" onRetry={() => onAction({ type: 'retry' })} />
      </View>
    )
  }
  if (kind === 'audio') {
    return (
      <View style={{ gap: space.s4 }}>
        <Name title={title} />
        <Controls {...props} />
      </View>
    )
  }
  const loading = state.phase === 'loading'
  const toggle = () => onAction({ type: state.isPlaying ? 'pause' : 'play' })
  const doing = loading ? strings.loading : state.isPlaying ? labels.pause : labels.play
  const leave = () => onAction({ type: 'fullScreen', full: false })
  return (
    <View style={{ gap: space.s4 }}>
      <NessiePressable
        feedback="fade"
        disabled={loading}
        onPress={toggle}
        accessibilityLabel={`${doing}, ${title}`}
        style={{
          aspectRatio: state.aspectRatio ?? 16 / 9, maxHeight: size.mediaHeight, borderRadius: radius.md,
          overflow: 'hidden', backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center',
        }}
      >
        {state.phase === 'ready' && !state.isFullScreen ? <View style={fill}>{picture}</View> : null}
        {state.phase !== 'ready' && props.poster
          ? <Image source={props.poster} resizeMode="contain" style={fill} />
          : null}
        {loading ? <ActivityIndicator size="large" color="#ffffff" /> : null}
        {!loading && !state.isPlaying ? (
          <View
            style={{
              width: size.fab, height: size.fab, borderRadius: radius.full, backgroundColor: palette.accent,
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <NessieIcon name="play" size="xl" tint={palette.onAccent} />
          </View>
        ) : null}
      </NessiePressable>
      {state.phase === 'ready' ? <Controls {...props} /> : null}
      <Modal visible={state.isFullScreen === true} animationType="fade" onRequestClose={leave}>
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.surface }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.s16, gap: space.s8 }}>
            <View style={{ flex: 1 }}><Name title={title} /></View>
            <NessieIconButton icon="collapse" label={labels.exitFullScreen} onPress={leave} />
          </View>
          <NessiePressable
            feedback="fade"
            onPress={toggle}
            accessibilityLabel={`${doing}, ${title}`}
            style={{ flex: 1, backgroundColor: '#000000' }}
          >
            {picture}
          </NessiePressable>
          <View style={{ paddingHorizontal: space.s16, paddingVertical: space.s8 }}>
            <Controls {...props} />
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  )
}

function Name(props: { title: string }) {
  return (
    <NessieText variant="captionStrong" color="inkMuted" numberOfLines={1} ellipsizeMode="middle">
      {props.title}
    </NessieText>
  )
}

function Controls(props: Props) {
  const { title, kind, state, labels, onAction } = props
  const palette = useNessiePalette()
  const strings = useNessieStrings()
  // Where a finger holds the track. The player moves when it lets go.
  const [held, setHeld] = useState<number | null>(null)
  const length = state.length ?? 0
  const position = held ?? state.position ?? 0
  const speed = state.speed ?? 1
  const speeds = mediaSpeeds.map((choice) => ({
    title: mediaSpeedText(choice),
    selected: choice === speed,
    onPress: () => onAction({ type: 'speed', speed: choice }),
  }))
  return (
    <View style={{ flexDirection: 'row', gap: space.s8 }}>
      {state.phase === 'loading' ? (
        <View
          accessible
          accessibilityLabel={`${strings.loading}, ${title}`}
          style={{
            width: size.touchTarget, height: size.touchTarget, alignItems: 'center', justifyContent: 'center',
          }}
        >
          <ActivityIndicator color={palette.inkSubtle} />
        </View>
      ) : (
        <NessieIconButton
          icon={state.isPlaying ? 'pause' : 'play'}
          label={`${state.isPlaying ? labels.pause : labels.play}, ${title}`}
          variant="filled"
          onPress={() => onAction({ type: state.isPlaying ? 'pause' : 'play' })}
        />
      )}
      <View style={{ flex: 1 }}>
        <Track
          position={position}
          length={length}
          label={labels.position}
          spoken={labels.positionOf.replace('%1$s', mediaTime(position)).replace('%2$s', mediaTime(length))}
          onHold={setHeld}
          onSeek={(to) => onAction({ type: 'seek', position: to })}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <NessieText variant="caption" color="inkMuted" style={{ fontVariant: ['tabular-nums'] }}>
              {`${mediaTime(position)} / ${mediaTime(length)}`}
            </NessieText>
          </View>
          <NessieMenu sections={[speeds]} label={`${labels.speed}, ${mediaSpeedText(speed)}`}>
            <View
              style={{
                minWidth: size.touchTarget, minHeight: size.touchTarget, alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <NessieText variant="captionStrong">{mediaSpeedText(speed)}</NessieText>
            </View>
          </NessieMenu>
          <NessieIconButton
            icon={state.isMuted ? 'soundOff' : 'soundOn'}
            label={state.isMuted ? labels.unmute : labels.mute}
            size="compact"
            onPress={() => onAction({ type: 'mute', muted: !state.isMuted })}
          />
          {kind === 'video' && !state.isFullScreen ? (
            <NessieIconButton
              icon="expand"
              label={labels.fullScreen}
              size="compact"
              onPress={() => onAction({ type: 'fullScreen', full: true })}
            />
          ) : null}
        </View>
      </View>
    </View>
  )
}

/** The recording from its start to its end, always left to right, with a thumb to drag. */
function Track(props: {
  position: number
  length: number
  label: string
  spoken: string
  onHold: (position: number | null) => void
  onSeek: (position: number) => void
}) {
  const { position, length, onHold, onSeek } = props
  const palette = useNessiePalette()
  const [width, setWidth] = useState(0)
  const fraction = mediaFraction(position, length)
  const responder = useMemo(() => {
    let from = 0
    return PanResponder.create({
      onStartShouldSetPanResponder: () => length > 0,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        from = event.nativeEvent.locationX
      },
      onPanResponderMove: (_, gesture) => onHold(mediaPositionAt(from + gesture.dx, width, length)),
      onPanResponderRelease: (_, gesture) => {
        onHold(null)
        onSeek(mediaPositionAt(from + gesture.dx, width, length))
      },
      onPanResponderTerminate: () => onHold(null),
    })
  }, [length, width, onHold, onSeek])
  const step = (by: number) => onSeek(mediaPosition(position + by * mediaStep(length), length))
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ text: props.spoken }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      {...responder.panHandlers}
      style={{ height: size.touchTarget, justifyContent: 'center', direction: 'ltr' }}
    >
      <View pointerEvents="none">
        <View style={{ height: space.s4, borderRadius: radius.full, backgroundColor: palette.surfacePressed }} />
        <View
          style={{
            position: 'absolute', left: 0, height: space.s4, width: width * fraction, borderRadius: radius.full,
            backgroundColor: palette.accent,
          }}
        />
        <View
          style={{
            position: 'absolute', left: (width - space.s12) * fraction, top: (space.s4 - space.s12) / 2,
            width: space.s12, height: space.s12, borderRadius: radius.full, backgroundColor: palette.accent,
          }}
        />
      </View>
    </View>
  )
}
