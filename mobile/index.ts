import './src/lib/segmenter'
import './src/instrument'
import { registerRootComponent } from 'expo'
import { isSentryEnabled } from './src/lib/start-error-reporting'

import App from './App'

// registerRootComponent calls AppRegistry.registerComponent('main', () => App)
// and sets up the Expo environment for both native and web entry points.
const root = process.env.EXPO_PUBLIC_SENTRY_DSN && isSentryEnabled
  ? (require('@sentry/react-native') as typeof import('@sentry/react-native')).wrap(App)
  : App
registerRootComponent(root)
