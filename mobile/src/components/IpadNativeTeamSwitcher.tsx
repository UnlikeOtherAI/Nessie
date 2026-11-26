import { Pressable, StyleSheet, View } from 'react-native'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'

import { IpadNativeChromeSurface } from './IpadNativeChromeSurface'
import { NativeTeamAvatar, NativeTeamName } from './NativeTeamAvatar'
import { type IpadNativeChromeTheme } from '../lib/ipad-native-chrome'
import { useNativeCopy } from '../i18n/native'

type IpadNativeTeamSwitcherProps = {
  left: number
  maxWidth: number
  name: string
  showName: boolean
  accessibilityLabel?: string
  imageUrl: string | null
  onPress: () => void
  theme: IpadNativeChromeTheme
  top: number
}

export const IpadNativeTeamSwitcher = ({
  accessibilityLabel,
  imageUrl,
  left,
  maxWidth,
  name,
  showName,
  onPress,
  theme,
  top,
}: IpadNativeTeamSwitcherProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const showChevron = maxWidth >= 8 + 8 + 28 + 8 + 20
  return (
  <View pointerEvents="box-none" style={[styles.layer, { left, top }]}>
    <IpadNativeChromeSurface theme={theme}>
      <Pressable
        accessibilityLabel={accessibilityLabel ?? `${copy.account.switchTeam}, ${name}`}
        accessibilityRole="button"
        hitSlop={4}
        onPress={onPress}
        style={({ pressed }) => [
          styles.trigger,
          { maxWidth: maxWidth - 8 },
          pressed ? { backgroundColor: theme.pressedBackgroundColor } : null,
        ]}
      >
        <NativeTeamAvatar
          backgroundColor={theme.activeBackgroundColor}
          imageUrl={imageUrl}
          label={name}
          size={28}
          textColor={theme.activeTintColor}
        />
        {showName && showChevron && <NativeTeamName name={name} width={maxWidth - 88}
          style={{ ...styles.name, color: theme.inactiveTintColor }} />}
        {showChevron && <MaterialIcons color={theme.inactiveTintColor} name="keyboard-arrow-down" size={20} />}
      </Pressable>
    </IpadNativeChromeSurface>
  </View>
  )
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    zIndex: 20,
  },
  name: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  trigger: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    borderRadius: 17,
  },
})
