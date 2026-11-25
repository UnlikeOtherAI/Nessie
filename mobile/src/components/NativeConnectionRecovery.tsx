import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import type { NativeCopy } from '../i18n/native'
import type { NativeShellPresentation } from './native-shell-presentation'
import { isDark } from '../lib/webview-inject'
import { nativeReadableForeground } from '../lib/native-readable-foreground'

type Props = {
  copy: NativeCopy['connection']
  onRetry: () => void
  presentation: NativeShellPresentation
  retrying: boolean
}

/** Native UI stays available even when the hosted admin cannot load. */
export const NativeConnectionRecovery = ({ copy, onRetry, presentation, retrying }: Props): React.JSX.Element => {
  const android = Platform.OS === 'android'
  const colors = android ? presentation.chatColors : undefined
  const surface = colors?.surface ?? presentation.background
  const dark = isDark(surface)
  const defaultText = dark ? '#f4f4f5' : '#27231f'
  const defaultMuted = dark ? '#b4b8c0' : '#74665b'
  const chromeText = presentation.pageOwnsChrome ? presentation.phoneText : defaultText
  const chromeMuted = presentation.pageOwnsChrome ? presentation.phoneTextMuted : defaultMuted
  const text = android ? nativeReadableForeground(surface, colors?.text ?? chromeText, defaultText)
    : chromeText
  const muted = android
    ? nativeReadableForeground(surface, colors?.textMuted ?? chromeMuted, defaultMuted) : chromeMuted
  const onAccent = android
    ? nativeReadableForeground(presentation.strongAccent, presentation.phoneOnAccent, text) : presentation.phoneOnAccent
  return (
  <View style={[styles.screen, { backgroundColor: surface }]}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, { color: text }]}>{copy.title}</Text>
      <Text style={[styles.description, { color: muted }]}>{copy.description}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ busy: retrying, disabled: retrying }}
        disabled={retrying} onPress={onRetry}
        style={[styles.button, { backgroundColor: presentation.strongAccent }]}>
        {retrying ? <ActivityIndicator color={onAccent} /> : null}
        <Text style={[styles.buttonText, { color: onAccent }]}>
          {retrying ? copy.retrying : copy.retry}
        </Text>
      </Pressable>
    </View>
  </View>
)
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24 },
  content: { alignItems: 'center', gap: 16, maxWidth: 360 },
  title: { fontSize: 24, fontWeight: '600', textAlign: 'center' },
  description: { fontSize: 16, lineHeight: 24, textAlign: 'center' },
  button: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', gap: 10,
    justifyContent: 'center', minHeight: 48, minWidth: 160, paddingHorizontal: 24, paddingVertical: 12 },
  buttonText: { fontSize: 16, fontWeight: '600' },
})
