import { Pressable, StyleSheet, Text, useColorScheme, type TextProps } from 'react-native'

export const useDictationColours = () => useColorScheme() === 'dark'
  ? { background: '#1d1e1b', card: '#282a25', text: '#f1f2ec', muted: '#afb2a7', line: '#45483e', accent: '#d9e3c3', onAccent: '#22271c', danger: '#ffb4a4' }
  : { background: '#f4f4ee', card: '#ffffff', text: '#292c23', muted: '#686e5f', line: '#dfe2d6', accent: '#303a25', onAccent: '#ffffff', danger: '#a83725' }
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
const styles = StyleSheet.create({
  button: { minHeight: 48, borderWidth: 1, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 15, lineHeight: 22, fontWeight: '600', textAlign: 'center' },
})
