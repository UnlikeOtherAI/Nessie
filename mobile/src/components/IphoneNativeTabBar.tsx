import { StyleSheet, View } from 'react-native'
import TabView from 'react-native-bottom-tabs'

import { useNativeCopy } from '../i18n/native'
import {
  NATIVE_MORE_TAB_INDEX,
  compactNativeTabNavigationState,
} from '../lib/compact-native-tab-navigation'
import { getIphoneTabBarHostHeight } from '../lib/iphone-tab-bar'
import { type NativeTabNavigationState } from '../lib/native-shell-layout'
import { TABS, type TabDef } from '../lib/tabs'

type IphoneNativeTabBarProps = {
  tabs?: TabDef[]
  activeTintColor: string
  bottomInset: number
  inactiveTintColor: string
  navigationState: NativeTabNavigationState
  onIndexChange: (index: number) => void
  onMore: () => void
}

/**
 * Keep iOS navigation in the native tab controller. Its transparent
 * scroll-edge appearance lets the page-matched native root supply the backdrop
 * without a second tinted slab, while theme-resolved active and inactive tints
 * keep icons and titles legible over both dark menus and light pages.
 */
export const IphoneNativeTabBar = ({
  activeTintColor,
  bottomInset,
  inactiveTintColor,
  navigationState,
  onIndexChange,
  onMore,
  tabs = TABS,
}: IphoneNativeTabBarProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const iphoneState = compactNativeTabNavigationState(navigationState, copy.tabs.more)
  const handleIndexChange = (index: number): void => {
    if (index !== NATIVE_MORE_TAB_INDEX) {
      onIndexChange(index)
      return
    }
    onMore()
  }

  return <View style={[styles.host, { height: getIphoneTabBarHostHeight(bottomInset) }]}>
    <TabView
      getIcon={({ route }) => {
        if (route.image) return { uri: route.image, width: 24, height: 24, scale: 3 }
        if (route.key.startsWith('project:')) return { sfSymbol: 'folder' }
        if (route.key === 'more') return { sfSymbol: 'ellipsis' }
        const tab = tabs.find((item) => item.key === route.key)
        return tab ? { sfSymbol: tab.sfSymbol } : undefined
      }}
      navigationState={iphoneState}
      onIndexChange={handleIndexChange}
      renderScene={() => <View style={styles.scene} />}
      scrollEdgeAppearance="transparent"
      tabBarActiveTintColor={activeTintColor}
      tabBarInactiveTintColor={inactiveTintColor}
      translucent
    />
  </View>
}

const styles = StyleSheet.create({
  host: {
    backgroundColor: 'transparent',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 20,
  },
  scene: {
    backgroundColor: 'transparent',
    flex: 1,
  },
})
