import { Platform, StyleSheet } from 'react-native'
import { loadNativeChatView, type NativeChatAction } from '../../modules/nessie-chat'
import type { TeamPicker } from '../../modules/nessie-chat/catalogue.generated'
import type { NativeLocale } from '../i18n/native'
import { AndroidPage } from './AndroidPages'
import { nativeChatPalette } from './native-chat-palette'
import { applyNativeFocusChrome } from './native-focus-chrome'
import type { NativeShellPresentation } from './native-shell-presentation'

const Picker = Platform.OS === 'ios' ? loadNativeChatView() : null

type Snapshot = { owner: string; revision: number; model: TeamPicker }

/**
 * The team list in this platform's own sheet, whoever keeps its rows. It stays
 * mounted while it is closed: iOS closes the sheet when the snapshot goes.
 */
export function TeamPickerSheet({ snapshot, presentation, language, onAction }: {
  snapshot: Snapshot | null
  presentation: NativeShellPresentation
  language: NativeLocale
  onAction: (event: NativeChatAction) => void
}) {
  const theme = applyNativeFocusChrome(presentation)
  if (Platform.OS === 'android' && snapshot) return (
    <AndroidPage key={snapshot.owner} owner="team-picker" column={JSON.stringify(snapshot)}
      palette={nativeChatPalette(theme, 0, language)} onAction={({ nativeEvent }) => {
        if (nativeEvent.revision === snapshot.revision) onAction({ ...nativeEvent, owner: snapshot.owner })
      }} />
  )
  return Picker && <Picker owner="team-picker" teamPicker={snapshot ? JSON.stringify(snapshot) : undefined}
    palette={{ surface: theme.background, text: theme.phoneText, textMuted: theme.phoneTextMuted,
      accent: theme.accent, onAccent: theme.phoneOnAccent, ...theme.chatColors, language }}
    style={styles.presenter} onAction={({ nativeEvent }) => onAction(nativeEvent)} />
}

const styles = StyleSheet.create({ presenter: { position: 'absolute', width: 1, height: 1 } })
