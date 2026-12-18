import { useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { Animated, PanResponder, View } from 'react-native'
import type { IconName } from '../theme/icons.generated'
import { NessieIcon, NessiePressable, NessieText } from '../theme/primitives'
import { toneFill, useNessiePalette } from '../theme/theme'
import type { NessieTone } from '../theme/theme'
import { motion, size, space } from '../theme/tokens.generated'

/** One action behind a row. Every swipe action must also be reachable another way: a menu, the detail screen. */
export type NessieSwipeAction = { title: string; icon: IconName; tone?: NessieTone; onPress: () => void }

const actionWidth = size.avatarXl + space.s8

/**
 * A row with actions behind it, shown by dragging the row sideways. `leading` actions sit under the
 * start edge and `trailing` under the end edge, at most two a side. Assistive technology gets the
 * same actions by name.
 */
export function NessieSwipeRow(props: {
  leading?: NessieSwipeAction[]
  trailing?: NessieSwipeAction[]
  children: ReactNode
}) {
  const palette = useNessiePalette()
  const leading = (props.leading ?? []).slice(0, 2)
  const trailing = (props.trailing ?? []).slice(0, 2)
  const offset = useRef(new Animated.Value(0)).current
  const resting = useRef(0)
  const limits = useRef({ start: 0, end: 0 })
  limits.current = { start: leading.length * actionWidth, end: trailing.length * actionWidth }

  const settle = (to: number) => {
    resting.current = to
    Animated.timing(offset, { toValue: to, duration: motion.base, useNativeDriver: true }).start()
  }
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > space.s12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
        onPanResponderMove: (_, gesture) => {
          const { start, end } = limits.current
          offset.setValue(Math.max(-end, Math.min(start, resting.current + gesture.dx)))
        },
        onPanResponderRelease: (_, gesture) => {
          const { start, end } = limits.current
          const at = resting.current + gesture.dx
          if (at > start / 2 && start > 0) settle(start)
          else if (at < -end / 2 && end > 0) settle(-end)
          else settle(0)
        },
        onPanResponderTerminate: () => settle(0),
      }),
    // The responder reads the latest limits through refs, so it is created once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const tile = (action: NessieSwipeAction) => (
    <NessiePressable
      key={action.title}
      feedback="fade"
      accessibilityLabel={action.title}
      onPress={() => {
        settle(0)
        action.onPress()
      }}
      style={{
        width: actionWidth,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.s2,
        backgroundColor: toneFill(palette, action.tone ?? 'accent'),
      }}
    >
      <NessieIcon name={action.icon} tint={palette.onAccent} />
      <NessieText variant="micro" tint={palette.onAccent} numberOfLines={1}>
        {action.title}
      </NessieText>
    </NessiePressable>
  )
  const actions = [...leading, ...trailing]
  return (
    <View
      accessibilityActions={actions.map((action) => ({ name: action.title, label: action.title }))}
      onAccessibilityAction={(event) =>
        actions.find((action) => action.title === event.nativeEvent.actionName)?.onPress()
      }
      style={{ overflow: 'hidden' }}
    >
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row' }}>
        {leading.map(tile)}
        <View style={{ flex: 1 }} />
        {trailing.map(tile)}
      </View>
      <Animated.View
        {...responder.panHandlers}
        style={{ backgroundColor: palette.surface, transform: [{ translateX: offset }] }}
      >
        {props.children}
      </Animated.View>
    </View>
  )
}
