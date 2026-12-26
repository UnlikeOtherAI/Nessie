import './src/lib/segmenter'
import './src/instrument'
import { registerRootComponent } from 'expo'
import { mobileSentryDsn } from './src/lib/error-reporting'

import App from './App'

// Avoid evaluating @sentry/react-native (and OpenTelemetry) when no Sentry DSN is configured.
const root = mobileSentryDsn(process.env.EXPO_PUBLIC_SENTRY_DSN)
  ? (require('@sentry/react-native') as typeof import('@sentry/react-native')).wrap(App)
  : App

// registerRootComponent calls AppRegistry.registerComponent('main', () => App)
// and sets up the Expo environment for both native and web entry points.
registerRootComponent(root)
