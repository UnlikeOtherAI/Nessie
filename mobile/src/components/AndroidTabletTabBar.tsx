import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { BlurView } from 'expo-blur'
import type { RefObject } from 'react'
import { Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'

import { compactNativeTabNavigationState, NATIVE_MORE_TAB_INDEX } from '../lib/compact-native-tab-navigation'
import type { NativeTabNavigationState } from '../lib/native-shell-layout'
import { ANDROID_COMPOSE_DOCK_HEIGHT, androidDockGeometry } from '../lib/android-tablet-dock'
import { withOpacity } from '../lib/ipad-native-chrome'
import type { NativeAttentionBadges } from '../lib/native-shell-layout'
import { nativeTabTitles, TABS, type TabDef } from '../lib/tabs'
import { useNativeCopy } from '../i18n/native'
import { AndroidPage, hasAndroidPages } from './AndroidPages'

type AndroidTabletTabBarProps = {
  tabs?: TabDef[]
  navigationState?: NativeTabNavigationState
  onMore?: () => void
  activeIndex: number
  badgeCounts: NativeAttentionBadges
  blurTarget: RefObject<View | null>
  activeTintColor: string
  bottom: number
  dark: boolean
  inactiveTintColor: string
  // Sideways, the pill is shorter and lays each label beside its icon rather
  // than under it. Its height comes from `androidDockGeometry`, the same
  // answer the page's bottom clearance is spent from, so the two cannot drift.
  landscape: boolean
  onAccentColor: string
  onIndexChange: (index: number) => void
  rippleColor: string
  surfaceColor: string
}

export const AndroidTabletTabBar = ({
  activeIndex, navigationState, onMore,
  badgeCounts,
  blurTarget,
  activeTintColor,
  bottom,
  dark,
  inactiveTintColor,
  landscape,
  onAccentColor,
  onIndexChange,
  rippleColor,
  surfaceColor,
  tabs: destinations = TABS,
}: AndroidTabletTabBarProps): React.JSX.Element => {
  const copy = useNativeCopy()
  const { width, fontScale } = useWindowDimensions()
  // Six 48dp touch targets leave no room for full translated labels on a
  // narrow phone. Keep the icons and accessible names instead of shrinking
  // the type or clipping destinations. Larger text reaches this layout sooner.
  const dockWidth = Math.min(width * 0.96, 700)
  const iconsOnly = dockWidth < (landscape ? 700 : 600) * fontScale
  const baseTabs = nativeTabTitles(copy.tabs, destinations)
  const compact = navigationState && navigationState.routes.length > (hasAndroidPages ? 5 : 6)
    ? compactNativeTabNavigationState(navigationState, copy.tabs.more) : null
  const tabs = compact ? compact.routes.map(route => ({ ...route,
    materialIcon: baseTabs.find(tab => tab.key === route.key)?.materialIcon ?? (route.key === 'more' ? 'more-horiz' : 'folder-open'),
  })) : baseTabs
  const select = (index: number) => {
    if (compact && index === NATIVE_MORE_TAB_INDEX) onMore?.()
    else onIndexChange(index)
  }
  if (hasAndroidPages && navigationState) {
    const model = compact ?? navigationState
    return <AndroidPage owner="dock" column={JSON.stringify({ model })}
      palette={{ rail: surfaceColor, railInk: inactiveTintColor, accent: activeTintColor, onAccent: onAccentColor }}
      style={{ position: 'absolute', left: 0, right: 0, bottom, height: ANDROID_COMPOSE_DOCK_HEIGHT }}
      onAction={({ nativeEvent }) => {
        const next = model.routes.findIndex(route => route.key === nativeEvent.value)
        if (nativeEvent.id === 'select' && next >= 0) select(next)
      }} />
  }
  return (
  <View pointerEvents="box-none" style={[styles.layer, { bottom }]}>
    <View
      style={[
        styles.bar,
        landscape ? styles.barLandscape : null,
        {
          backgroundColor: withOpacity(surfaceColor, 0.18),
          height: androidDockGeometry(landscape).height,
        },
      ]}
    >
      <View style={[
        styles.glass,
        landscape ? styles.glassLandscape : null,
        {
          borderColor: withOpacity(inactiveTintColor, dark ? 0.32 : 0.24),
          borderTopColor: withOpacity(inactiveTintColor, dark ? 0.42 : 0.34),
        },
      ]}>
        <BlurView
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={blurTarget}
          intensity={70}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          tint={dark ? 'dark' : 'light'}
        />
        {/* Preserve the palette above work surfaces of either appearance. */}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: withOpacity(surfaceColor, Number(Platform.Version) < 31 ? 1 : 0.94) },
          ]}
        />
        {tabs.map((tab, index) => {
          const active = index === (compact?.index ?? activeIndex)
          const color = active ? onAccentColor : inactiveTintColor
          const image = navigationState?.routes.find(route => route.key === tab.key)?.image
          const badge = compact ? Number(compact.routes[index]?.badge ?? 0)
            : badgeCounts[tab.key as keyof NativeAttentionBadges] ?? 0

          return (
            <Pressable
              accessible
              accessibilityLabel={tab.title}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              android_ripple={{ borderless: false, color: rippleColor }}
              hitSlop={2}
              key={tab.key}
              onAccessibilityTap={() => select(index)}
              onPress={() => select(index)}
              style={({ pressed }) => [
                styles.tab,
                landscape ? styles.tabLandscape : null,
                active ? { backgroundColor: activeTintColor } : null,
                pressed ? styles.tabPressed : null,
              ]}
              testID={`android-tab-${tab.key}`}
            >
              {image ? <Image accessible={false}
                resizeMode="contain" source={{ uri: image }}
                style={{ width: landscape ? 20 : 24, height: landscape ? 20 : 24 }} /> : <MaterialIcons
                color={color}
                name={tab.materialIcon}
                size={landscape ? 20 : 24}
              />}
              {!iconsOnly ? (
                <Text
                  numberOfLines={1}
                  style={[styles.label, landscape ? styles.labelLandscape : null, { color }]}
                >
                  {tab.title}
                </Text>
              ) : null}
              {badge > 0 ? (
                <Text style={[styles.badge, {
                  backgroundColor: active ? onAccentColor : activeTintColor,
                  color: active ? activeTintColor : onAccentColor,
                }]}>
                  {badge > 99 ? '99+' : badge}
                </Text>
              ) : null}
            </Pressable>
          )
        })}
      </View>
    </View>
  </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: 2,
    right: 4,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    overflow: 'hidden',
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 16,
    textAlign: 'center',
  },
  bar: {
    // Six 48-point tab targets and the glass inset still fit a 320-point phone.
    width: '96%',
    maxWidth: 700,
    borderRadius: 35,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
  },
  barLandscape: { borderRadius: 25 },
  glass: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 6,
    borderWidth: 1,
    borderRadius: 35,
    overflow: 'hidden',
  },
  glassLandscape: {
    padding: 4,
    borderRadius: 25,
  },
  label: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 14,
  },
  labelLandscape: {
    marginTop: 0,
    marginLeft: 6,
  },
  layer: {
    position: 'absolute',
    right: 0,
    left: 0,
    zIndex: 20,
    alignItems: 'center',
  },
  tab: {
    alignSelf: 'stretch',
    minWidth: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  // Icon and label side by side: the row is what buys back the height, and it
  // keeps every tab's target the full width of its lane.
  tabLandscape: {
    flexDirection: 'row',
    borderRadius: 21,
  },
  tabPressed: {
    opacity: 0.74,
  },
})
