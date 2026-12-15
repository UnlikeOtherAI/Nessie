import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { Pressable, processColor, StyleSheet, Text, useColorScheme, type TextProps } from 'react-native'
import { isDark } from '../lib/native-colour'

const defaultColours = (dark: boolean) => dark
  ? { background: '#1d1e1b', card: '#282a25', text: '#f1f2ec', muted: '#afb2a7', line: '#45483e', accent: '#d9e3c3', onAccent: '#22271c', danger: '#ffb4a4', tray: '#141512' }
  : { background: '#f4f4ee', card: '#ffffff', text: '#292c23', muted: '#686e5f', line: '#dfe2d6', accent: '#303a25', onAccent: '#ffffff', danger: '#a83725', tray: '#dcdfd3' }

const readDictationPalette = (palette: Record<string, string> | undefined) => {
  const color = (key: string) => {
    const value = palette?.[key]
    return typeof value === 'string' && processColor(value) != null ? value : undefined
  }
  const background = color('surface')
  const text = color('text')
  const accent = color('contentAccent')
  const onAccent = color('contentOnAccent')
  if (!background || !text || !accent || !onAccent) return undefined
  const fallback = defaultColours(isDark(background))
  const line = color('divider') ?? fallback.line
  return {
    background, text, accent, onAccent, line,
    card: color('controlSurface') ?? fallback.card,
    muted: color('textMuted') ?? fallback.muted,
    danger: color('danger') ?? fallback.danger,
    tray: color('controlPressed') ?? fallback.tray,
    switchTrack: { false: line, true: accent },
  }
}

const DictationPalette = createContext<ReturnType<typeof readDictationPalette>>(undefined)

export const DictationPaletteProvider = ({ palette, children }: {
  palette: Record<string, string> | undefined
  children: ReactNode
}) => {
  const colours = useMemo(() => readDictationPalette(palette), [palette])
  return <DictationPalette.Provider value={colours}>{children}</DictationPalette.Provider>
}

export const useDictationColours = () => {
  const palette = useContext(DictationPalette)
  const systemDark = useColorScheme() === 'dark'
  return palette ?? { ...defaultColours(systemDark), switchTrack: undefined }
}
export const DictationText = ({ style, ...props }: TextProps) => {
  const colours = useDictationColours()
  return <Text {...props} style={[{ color: colours.text, fontSize: 15, lineHeight: 22 }, style]} />
}
export const DictationButton = ({ title, onPress, disabled = false, primary = false, danger = false }: {
  title: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean
}) => {
  const colours = useDictationColours()
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, { borderColor: primary ? colours.accent : colours.line,
      backgroundColor: primary ? colours.accent : colours.card, opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
    <Text style={[styles.label, { color: primary ? colours.onAccent : danger ? colours.danger : colours.text }]}>
      {title}
    </Text>
  </Pressable>
}
/** A key cap: the keyboard screens draw every key with this, so Android and iPhone keys match. */
export const DictationKey = ({ label, onPress, onPressIn, onPressOut, disabled = false, wide = false,
  active = false, accessibilityLabel }: {
  label: string; onPress?: () => void; onPressIn?: () => void; onPressOut?: () => void
  disabled?: boolean; wide?: boolean; active?: boolean; accessibilityLabel?: string
}) => {
  const colours = useDictationColours()
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
    accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} onPressIn={onPressIn} onPressOut={onPressOut}
    style={({ pressed }) => [styles.key, wide ? styles.wide : null, {
      backgroundColor: active ? colours.danger : wide ? colours.accent : colours.card, borderColor: colours.line,
      opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
    <Text numberOfLines={wide ? 2 : 1} adjustsFontSizeToFit minimumFontScale={0.7}
      style={[wide ? styles.wideLabel : styles.keyLabel,
      { color: active ? colours.background : wide ? colours.onAccent : colours.text }]}>
      {label}
    </Text>
  </Pressable>
}
const styles = StyleSheet.create({
  key: { flexGrow: 1, flexBasis: '22%', minHeight: 52, borderWidth: 1, borderBottomWidth: 3, borderRadius: 10, alignItems: 'center',
    justifyContent: 'center', paddingHorizontal: 6 },
  wide: { flexGrow: 0, flexBasis: 'auto', alignSelf: 'stretch', minHeight: 96, borderRadius: 16 },
  keyLabel: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  wideLabel: { fontSize: 18, lineHeight: 24, fontWeight: '700', textAlign: 'center' },
  button: { minHeight: 48, borderWidth: 1, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 15, lineHeight: 22, fontWeight: '600', textAlign: 'center' },
})
