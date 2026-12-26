import { useEffect, useRef, useState } from 'react'
import { Animated, Platform, StyleSheet, type ViewStyle } from 'react-native'
import type { NativeChatAction } from '../../modules/nessie-chat'
import type { FamilyChromeModel } from '../core/navigation/family-chrome'
import { AndroidPage } from './AndroidPages'
import { Screen } from './NativeScreens'

/** What the native view answers to, in place of a session. */
const OWNER = 'family-chrome'
/** `NessieMotion.base`: the bar leaves and returns with the push it belongs to. */
const MOVE_MS = 250
/**
 * On iOS the bar slides itself (`FamilyChrome.swift`). Moved from here, SwiftUI is not told, and an app
 * that opened inside a chat kept telling VoiceOver its tabs were below the screen.
 */
const SLIDES_ITSELF = Platform.OS === 'ios'

export type FamilyShell = {
  model: FamilyChromeModel
  /** The colours, the language and who is looking (`nativeChatPalette`). */
  palette: Record<string, string>
  /** The column's width, or 0 while the sections stand in a bar. */
  width: number
  /** The bar's own height as it was last measured, the home indicator's room included. */
  barHeight: number
  /** A section's first screen is open and nobody is writing, so the bar is there. */
  barShown: boolean
  /** The room under the bar that its ground covers. */
  floor: number
  onSelect(section: string): void
  onBarHeight(height: number): void
}

/** Nessie Family's own tab bar or side column (`FamilyChrome.swift`, `FamilyChrome.kt`). */
export const FamilyShellChrome = (
  { model, palette, width, barHeight, barShown, floor, onSelect, onBarHeight }: FamilyShell,
): React.JSX.Element => {
  const bar = model.place === 'bar'
  const away = useRef(new Animated.Value(barShown ? 0 : 1)).current
  const [present, setPresent] = useState(barShown)
  useEffect(() => {
    if (barShown) setPresent(true)
    const move = Animated.timing(away, { toValue: barShown ? 0 : 1, duration: MOVE_MS, useNativeDriver: true })
    move.start(({ finished }) => { if (finished && !barShown) setPresent(false) })
    return () => { move.stop() }
  }, [away, barShown])

  const receive = ({ nativeEvent: { id, value } }: { nativeEvent: NativeChatAction }): void => {
    if (id === 'select') onSelect(value)
    else if (id === 'height' && bar) onBarHeight(Number(value))
  }
  const column = JSON.stringify({ revision: 0, model: { ...model, floor, shown: !bar || barShown } })
  const View = Platform.OS === 'ios' ? Screen : AndroidPage
  const place: ViewStyle = bar
    ? { left: 0, right: 0, bottom: 0, height: barHeight } : { left: 0, top: 0, bottom: 0, width }
  return (
    <Animated.View pointerEvents={bar && !barShown ? 'none' : 'auto'}
      accessibilityElementsHidden={bar && !barShown}
      importantForAccessibility={bar && !barShown ? 'no-hide-descendants' : 'auto'}
      style={[styles.stands, place, bar && !SLIDES_ITSELF && {
        opacity: present ? 1 : 0,
        transform: [{ translateY: away.interpolate({ inputRange: [0, 1], outputRange: [0, barHeight] }) }],
      }]}>
      {View && <View owner={OWNER} column={column} palette={palette} onAction={receive}
        style={StyleSheet.absoluteFill} />}
    </Animated.View>
  )
}

const styles = StyleSheet.create({ stands: { position: 'absolute' } })
