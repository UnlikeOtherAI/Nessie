import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { IpadNativeChromeTheme } from '../lib/ipad-native-chrome'
import type { NativeTabNavigationState } from '../lib/native-shell-layout'
import type { TabDef } from '../lib/tabs'
import { IpadNativeChromeSurface } from './IpadNativeChromeSurface'

export const DUO_TAB_RAIL_WIDTH = 66
export const DUO_TAB_RAIL_GAP = 8

type Props = {
  bottom: number
  navigationState: NativeTabNavigationState
  onIndexChange: (index: number) => void
  tabs: TabDef[]
  theme: IpadNativeChromeTheme
  top: number
}

export const DuoNativeTabRail = ({
  bottom, navigationState, onIndexChange, tabs, theme, top,
}: Props): React.JSX.Element => (
  <View pointerEvents="box-none" style={[styles.column, { top, bottom }]}>
    <IpadNativeChromeSurface style={styles.surface} theme={theme}>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
        {tabs.map((tab, index) => {
          const route = navigationState.routes[index]
          const selected = index === navigationState.index
          const color = selected ? theme.activeForegroundColor : theme.inactiveTintColor
          return (
            <Pressable key={tab.key} accessibilityLabel={route?.title ?? tab.title}
              accessibilityRole="tab" accessibilityState={{ selected }} testID={`duo-tab-${tab.key}`}
              onAccessibilityTap={() => onIndexChange(index)} onPress={() => onIndexChange(index)}
              style={({ pressed }) => [styles.tab, selected && { backgroundColor: theme.activeBackgroundColor },
                pressed && { backgroundColor: theme.pressedBackgroundColor }]}>
              {route?.image ? <Image accessible={false} source={{ uri: route.image }} style={styles.image} />
                : <MaterialIcons name={tab.materialIcon} size={22} color={color} />}
              <Text numberOfLines={1} style={[styles.label, { color }]}>{route?.title ?? tab.title}</Text>
              {route?.badge ? <Text style={[styles.badge, {
                backgroundColor: theme.activeTintColor, color: theme.activeForegroundColor,
              }]}>{Number(route.badge) > 99 ? '99+' : route.badge}</Text> : null}
            </Pressable>
          )
        })}
      </ScrollView>
    </IpadNativeChromeSurface>
  </View>
)

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: 1, right: 2, paddingHorizontal: 3, borderRadius: 7, fontSize: 10 },
  column: { position: 'absolute', right: DUO_TAB_RAIL_GAP, width: DUO_TAB_RAIL_WIDTH, justifyContent: 'center' },
  image: { width: 22, height: 22, borderRadius: 4 },
  label: { fontSize: 9, fontWeight: '600', maxWidth: '100%' },
  surface: { height: 'auto', maxHeight: '100%', flexDirection: 'column', alignItems: 'stretch' },
  tab: { minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 16, paddingHorizontal: 2 },
})
