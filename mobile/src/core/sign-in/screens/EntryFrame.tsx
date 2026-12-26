import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { NessieScreen, NessieTopBar } from '@nessie/mobile-ui/shell'
import { nativeChatPalette } from '../../../components/native-chat-palette'
import type { NativeShellPresentation } from '../../../components/native-shell-presentation'
import type { NativeLocale } from '../../../i18n/native'
import { ScreenTheme } from '../../theme/ScreenTheme'

type Props = {
  presentation: NativeShellPresentation
  locale: NativeLocale
  /** A screen somebody can leave has a bar with its title. The front door has none. */
  title?: string
  onClose?: () => void
  bottomBar?: ReactNode
  children: ReactNode
}

/** A screen of the entrance. It covers the whole app, so it keeps clear of the system's own bars by itself. */
export function EntryFrame({ presentation, locale, title, onClose, bottomBar, children }: Props) {
  const { top } = useSafeAreaInsets()
  const bar = title
    ? <NessieTopBar title={title} leading={onClose && { kind: 'close', onPress: onClose }} />
    : <View style={{ height: top }} />
  return (
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <ScreenTheme palette={nativeChatPalette(presentation, 0, locale)} locale={locale}>
        <NessieScreen topBar={bar} bottomBar={bottomBar}>{children}</NessieScreen>
      </ScreenTheme>
    </View>
  )
}
