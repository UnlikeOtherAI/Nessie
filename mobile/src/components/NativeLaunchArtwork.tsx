import { useEffect } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'

import { APP_VARIANT } from '../app-variant'

const showsRibbons = APP_VARIANT.id === 'nessie'
const ribbons = require('../../assets/launch-ribbons.jpg')

// Keep the system launch screen in place until its matching in-app surface
// paints. A fast web boot can also dismiss it directly.
if (showsRibbons) void SplashScreen.preventAutoHideAsync().catch(() => undefined)

const dismissSystemSplash = (): void => {
  void SplashScreen.hideAsync().catch(() => undefined)
}

export const NativeLaunchArtwork = ({ pending }: { pending: boolean }): React.JSX.Element | null => {
  useEffect(() => {
    if (showsRibbons && !pending) dismissSystemSplash()
  }, [pending])

  if (!showsRibbons || !pending) return null

  return (
    <View style={styles.screen} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <StatusBar style="dark" />
      <Image source={ribbons} style={styles.artwork} resizeMode="contain" onLoadEnd={dismissSystemSplash} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: '#F8ECE0', zIndex: 1 },
  artwork: { width: '100%', height: '100%' },
})
