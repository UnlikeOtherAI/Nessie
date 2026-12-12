import { useEffect, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native'
import { SHELL_LAYER_KEY } from '@nessie/screen-bar'
import { NativeScreenBarRow, type NativeScreenBarRowProps } from './NativeScreenBarRow'
import { getIpadTopChromeLayout } from '../lib/ipad-native-chrome'
import { nativeScreenBarSlotBudget, nativeTabletBarSlotBudget } from '../lib/native-screen-bar'
import {
  currentNativeScreenBar, nativeScreenBarFor, nativeScreenBarTransitionLanes, type NativeScreenBarState,
} from '../lib/native-screen-bar-state'
import { getNativePhoneHeaderHeight } from '../lib/native-shell-layout'

type Props = Omit<NativeScreenBarRowProps, 'bar' | 'layerKey' | 'slotBudget' | 'width'> & {
  barState: NativeScreenBarState
  landscape: boolean
  split: boolean
  onTransitionEnd: () => void
  safeTop: number
  insetLeft?: number
  insetRight?: number
}

/** A constant native band, with two descriptor lanes moving with the web stack. */
export const NativeScreenBar = ({
  barState, landscape, split, onTransitionEnd, safeTop, insetLeft = 0, insetRight = 0, ...rowProps
}: Props): React.JSX.Element => {
  const { width: windowWidth } = useWindowDimensions()
  const width = windowWidth - insetLeft - insetRight
  const lanes = split ? null : nativeScreenBarTransitionLanes(barState)
  const resting = split ? nativeScreenBarFor(barState, SHELL_LAYER_KEY) : currentNativeScreenBar(barState)
  const transition = split ? null : barState.transition
  const progress = useRef(new Animated.Value(1)).current
  const reduceMotion = useRef(false)
  useEffect(() => {
    let cancelled = false
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => { if (!cancelled) reduceMotion.current = enabled }).catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged',
      (enabled) => { reduceMotion.current = enabled })
    return () => { cancelled = true; subscription.remove() }
  }, [])
  useEffect(() => {
    if (!transition) return
    progress.setValue(0)
    const animation = Animated.timing(progress, {
      duration: reduceMotion.current ? 0 : transition.durationMs,
      easing: Easing.bezier(0.22, 1, 0.36, 1), toValue: 1, useNativeDriver: true,
    })
    animation.start(({ finished }) => { if (finished) onTransitionEnd() })
    return () => animation.stop()
  }, [onTransitionEnd, progress, transition])
  const forward = transition?.direction === 'forward'
  const outgoingStyle = {
    opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, forward ? -24 : 24] }) }],
  }
  const incomingStyle = {
    opacity: progress,
    transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [forward ? 24 : -24, 0] }) }],
  }
  const shellLayout = getIpadTopChromeLayout({
    compactControlsWidth: 3 * 44, fullControlsWidth: (resting?.items.length ?? 0) * 44,
    hasTeam: resting?.leading?.kind === 'team', iconControlsWidth: 3 * 44,
    insetLeft: 0, insetRight: 0, leadingReservedWidth: 0, screenWidth: width, trailingReservedWidth: 0,
  })
  const slotBudget = split ? nativeTabletBarSlotBudget(shellLayout.mode)
    : nativeScreenBarSlotBudget(width, resting?.leading ?? null)
  return (
    <View pointerEvents="box-none" style={[styles.bar, {
      backgroundColor: rowProps.headerSurface, height: safeTop + getNativePhoneHeaderHeight(landscape),
    }]}>
      <View style={[styles.lanes, { marginTop: safeTop, marginLeft: insetLeft, marginRight: insetRight }]}>
        {lanes && transition ? <>
          <Animated.View pointerEvents="none" style={[styles.lane, outgoingStyle]}>
            <NativeScreenBarRow {...rowProps} bar={lanes.outgoing} key={transition.from}
              layerKey={transition.from} width={width}
              slotBudget={nativeScreenBarSlotBudget(width, lanes.outgoing?.leading ?? null)} />
          </Animated.View>
          <Animated.View style={[styles.lane, incomingStyle]}>
            <NativeScreenBarRow {...rowProps} bar={lanes.incoming} key={transition.to}
              layerKey={transition.to} width={width}
              slotBudget={nativeScreenBarSlotBudget(width, lanes.incoming?.leading ?? null)} />
          </Animated.View>
        </> : <View style={styles.lane}>
          <NativeScreenBarRow {...rowProps} bar={resting} key={split ? SHELL_LAYER_KEY : barState.currentLayerKey}
            layerKey={split ? SHELL_LAYER_KEY : barState.currentLayerKey} slotBudget={slotBudget} width={width} />
        </View>}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { left: 0, position: 'absolute', right: 0, top: 0, zIndex: 30 },
  lane: { ...StyleSheet.absoluteFillObject },
  lanes: { flex: 1 },
})
