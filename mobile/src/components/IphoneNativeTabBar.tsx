import { ActionSheetIOS, StyleSheet, View } from 'react-native'
import TabView from 'react-native-bottom-tabs'

import { useNativeCopy } from '../i18n/native'
import {
  IPHONE_MORE_TAB_INDEX,
  iphoneMoreChoiceTabIndex,
  iphoneTabNavigationState,
} from '../lib/iphone-tab-navigation'
import { getIphoneTabBarHostHeight } from '../lib/iphone-tab-bar'
import { type NativeTabNavigationState } from '../lib/native-shell-layout'
import { TABS } from '../lib/tabs'

type IphoneNativeTabBarProps = {
  activeTintColor: string
  bottomInset: number
  inactiveTintColor: string
  navigationState: NativeTabNavigationState
  onIndexChange: (index: number) => void
}

/**
 * Keep iOS navigation in the native tab controller. Its transparent
 * scroll-edge appearance lets the page-matched native root supply the backdrop
 * without the controller adding a separate tinted slab behind the glass bar.
 */
export const IphoneNativeTabBar = ({
  activeTintColor,
  bottomInset,
  inactiveTintColor,
  navigationState,
  onIndexChange,
}: IphoneNativeTabBarProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const iphoneState = iphoneTabNavigationState(navigationState, copy.tabs.more)
  const optionLabel = (index: number): string => {
    const route = navigationState.routes[index]
    return route.badge ? `${route.title} (${route.badge})` : route.title
  }
  const handleIndexChange = (index: number): void => {
    if (index !== IPHONE_MORE_TAB_INDEX) {
      onIndexChange(index)
      return
    }
    ActionSheetIOS.showActionSheetWithOptions({
      cancelButtonIndex: 2,
      options: [optionLabel(4), optionLabel(5), copy.toolbar.cancel],
      title: copy.tabs.more,
    }, (choice) => {
      const destination = iphoneMoreChoiceTabIndex(choice)
      if (destination !== null) onIndexChange(destination)
    })
  }

  return <View style={[styles.host, { height: getIphoneTabBarHostHeight(bottomInset) }]}>
    <TabView
      getIcon={({ route }) => {
        if (route.key === 'more') return { sfSymbol: 'ellipsis' }
        const tab = TABS.find((item) => item.key === route.key)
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
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 20,
  },
  scene: { flex: 1 },
})
