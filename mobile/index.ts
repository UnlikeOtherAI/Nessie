import './src/lib/segmenter'
import './src/instrument'
import * as Sentry from '@sentry/react-native'
import { registerRootComponent } from 'expo'

import App from './App'

// registerRootComponent calls AppRegistry.registerComponent('main', () => App)
// and sets up the Expo environment for both native and web entry points.
registerRootComponent(Sentry.wrap(App))
