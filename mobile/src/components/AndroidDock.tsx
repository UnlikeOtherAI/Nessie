import { compactNativeTabNavigationState, NATIVE_MORE_TAB_INDEX,
  type NativeTabNavigationState } from '../lib/compact-native-tab-navigation'
import { ANDROID_DOCK_HEIGHT } from '../lib/android-dock'
import { useNativeCopy } from '../i18n/native'
import { AndroidPage } from './AndroidPages'

type AndroidDockProps = {
  navigationState: NativeTabNavigationState
  /** The colours of `NessieTabBar`. */
  palette: { rail: string; railInk: string; accent: string; onAccent: string }
  bottom: number
  onIndexChange: (index: number) => void
  onMore: () => void
}

/** The Compose bar has room for five tabs. More takes the place of the fifth when there are others. */
const ROOM = 5

/** The tabs at the bottom of an Android phone, tablet or foldable, drawn in Compose. */
export const AndroidDock = ({
  navigationState, palette, bottom, onIndexChange, onMore,
}: AndroidDockProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const compact = navigationState.routes.length > ROOM
  const model = compact ? compactNativeTabNavigationState(navigationState, copy.tabs.more) : navigationState
  return <AndroidPage owner="dock" column={JSON.stringify({ model })} palette={palette}
    style={{ position: 'absolute', left: 0, right: 0, bottom, height: ANDROID_DOCK_HEIGHT }}
    onAction={({ nativeEvent }) => {
      const next = model.routes.findIndex(route => route.key === nativeEvent.value)
      if (nativeEvent.id !== 'select' || next < 0) return
      if (compact && next === NATIVE_MORE_TAB_INDEX) onMore()
      else onIndexChange(next)
    }} />
}
