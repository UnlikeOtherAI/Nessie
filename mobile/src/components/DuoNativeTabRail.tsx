import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { NativeTabNavigationState } from '../lib/compact-native-tab-navigation'
import { withOpacity } from '../lib/native-colour'
import type { TabDef } from '../lib/tabs'

export const DUO_TAB_RAIL_WIDTH = 66
export const DUO_TAB_RAIL_GAP = 8

type Props = {
  bottom: number
  navigationState: NativeTabNavigationState
  onIndexChange: (index: number) => void
  tabs: TabDef[]
  colors: { accent: string; onAccent: string; ink: string; surface: string }
  /** The window behind the rail is dark. */
  dark: boolean
  top: number
}

/** The tabs of an unfolded iPhone, at the side the system leaves free. */
export const DuoNativeTabRail = ({
  bottom, colors, dark, navigationState, onIndexChange, tabs, top,
}: Props): React.JSX.Element => (
  <View pointerEvents="box-none" style={[styles.column, { top, bottom }]}>
    <View style={[styles.surface, {
      backgroundColor: withOpacity(colors.surface, 0.88),
      borderColor: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.1)',
    }]}>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
        {tabs.map((tab, index) => {
          const route = navigationState.routes[index]
          const selected = index === navigationState.index
          const color = selected ? colors.onAccent : colors.ink
          return (
            <Pressable key={tab.key} accessibilityLabel={route?.title ?? tab.title}
              accessibilityRole="tab" accessibilityState={{ selected }} testID={`duo-tab-${tab.key}`}
              onAccessibilityTap={() => onIndexChange(index)} onPress={() => onIndexChange(index)}
              style={({ pressed }) => [styles.tab, selected && { backgroundColor: colors.accent },
                pressed && { backgroundColor: withOpacity(colors.accent, dark ? 0.82 : 0.76) }]}>
              {route?.image ? <Image accessible={false} source={{ uri: route.image }} style={styles.image} />
                : <MaterialIcons name={tab.materialIcon} size={22} color={color} />}
              <Text numberOfLines={1} style={[styles.label, { color }]}>{route?.title ?? tab.title}</Text>
              {route?.badge ? <Text style={[styles.badge, {
                backgroundColor: colors.accent, color: colors.onAccent,
              }]}>{Number(route.badge) > 99 ? '99+' : route.badge}</Text> : null}
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  </View>
)

const styles = StyleSheet.create({
  badge: { position: 'absolute', top: 1, right: 2, paddingHorizontal: 3, borderRadius: 7, fontSize: 10 },
  column: { position: 'absolute', right: DUO_TAB_RAIL_GAP, width: DUO_TAB_RAIL_WIDTH, justifyContent: 'center' },
  image: { width: 22, height: 22, borderRadius: 4 },
  label: { fontSize: 9, fontWeight: '600', maxWidth: '100%' },
  surface: {
    maxHeight: '100%', gap: 3, padding: 4, borderWidth: StyleSheet.hairlineWidth, borderRadius: 22,
    shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.12, shadowRadius: 18,
  },
  tab: { minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 16, paddingHorizontal: 2 },
})
