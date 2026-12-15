import { Pressable, StyleSheet, Text, View } from 'react-native'

import { type IpadNativeChromeTheme, withOpacity } from '../lib/ipad-native-chrome'
import { identityTileRadius } from '../lib/identity-shape'
import { NativeIdentityAvatar } from './NativeTeamAvatar'
import { useNativeCopy } from '../i18n/native'

export type IpadNativeAccount = {
  avatarUrl: string | null
  focusModeEnabled: boolean
  name: string | null
  presence: 'away' | 'offline' | 'online'
  statusEmoji: string | null
}

type IpadNativeAccountButtonProps = IpadNativeAccount & {
  accessibilityLabel?: string
  avatarForeground?: string
  disabled?: boolean
  selected?: boolean
  onPress: () => void
  theme: IpadNativeChromeTheme
}

const ACCOUNT_AVATAR_SIZE = 32

const PresenceBadge = ({
  focusModeEnabled,
  presence,
  theme,
}: Pick<IpadNativeAccountButtonProps, 'focusModeEnabled' | 'presence' | 'theme'>): React.JSX.Element => {
  const dot = focusModeEnabled
    ? { backgroundColor: '#ffffff' }
    : presence === 'online'
    ? { backgroundColor: '#20a86b' }
    : presence === 'away'
      ? { backgroundColor: '#e6a323' }
      : { backgroundColor: theme.surfaceColor, borderColor: theme.inactiveTintColor, borderWidth: 1.5 }

  return (
    <View style={[styles.presenceRing, { backgroundColor: theme.surfaceColor }]}>
      <View style={[styles.presenceDot, dot]}>
        {focusModeEnabled ? <View style={styles.focusPresenceDash} /> : null}
        {presence === 'away' ? <Text style={styles.awayMark}>z</Text> : null}
      </View>
    </View>
  )
}

// This is the native presentation of the web account trigger. Its press
// delegates to the WebView, which keeps the same account menu and actions.
export const IpadNativeAccountButton = ({
  accessibilityLabel,
  avatarForeground,
  disabled = false,
  selected = false,
  avatarUrl,
  focusModeEnabled,
  name,
  onPress,
  presence,
  statusEmoji,
  theme,
}: IpadNativeAccountButtonProps): React.JSX.Element => {
  const copy = useNativeCopy()
  return (
  <Pressable
    accessibilityLabel={accessibilityLabel ?? copy.account.menu}
    accessibilityRole="button"
    accessibilityState={{ disabled, selected }}
    disabled={disabled}
    hitSlop={4}
    onPress={onPress}
    style={({ pressed }) => [
      styles.trigger,
      disabled ? { opacity: 0.4 } : null,
      pressed ? { backgroundColor: theme.pressedBackgroundColor } : null,
    ]}
  >
    <NativeIdentityAvatar
      backgroundColor={focusModeEnabled
        ? withOpacity(avatarForeground ?? theme.activeForegroundColor, 0.22)
        : theme.activeTintColor}
      imageUrl={avatarUrl}
      initialsFallback="U"
      label={name ?? ''}
      purpose="person"
      size={ACCOUNT_AVATAR_SIZE}
      textColor={focusModeEnabled ? (avatarForeground ?? theme.activeForegroundColor) : '#ffffff'}
    />
    {statusEmoji ? (
      <View style={[styles.statusBadge, { backgroundColor: theme.surfaceColor }]}>
        <Text style={styles.statusEmoji}>{statusEmoji}</Text>
      </View>
    ) : null}
    <PresenceBadge focusModeEnabled={focusModeEnabled} presence={presence} theme={theme} />
  </Pressable>
  )
}

const styles = StyleSheet.create({
  awayMark: { color: '#2b2018', fontSize: 8, fontWeight: '700', lineHeight: 9 },
  focusPresenceDash: {
    borderColor: '#20a86b',
    borderRadius: 4,
    borderStyle: 'dashed',
    borderWidth: 1,
    bottom: 1,
    left: 1,
    position: 'absolute',
    right: 1,
    top: 1,
  },
  presenceDot: { alignItems: 'center', borderRadius: 5, height: 10, justifyContent: 'center', width: 10 },
  presenceRing: {
    alignItems: 'center',
    borderRadius: 7,
    bottom: -1,
    height: 14,
    justifyContent: 'center',
    position: 'absolute',
    right: -1,
    width: 14,
  },
  statusBadge: {
    alignItems: 'center',
    borderRadius: 8,
    height: 16,
    justifyContent: 'center',
    position: 'absolute',
    right: -4,
    top: -4,
    width: 16,
  },
  statusEmoji: { fontSize: 10, lineHeight: 12 },
  trigger: {
    alignItems: 'center', borderRadius: identityTileRadius(34), height: 34, justifyContent: 'center', width: 34,
  },
})
