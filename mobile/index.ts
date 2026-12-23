import './src/instrument'
import * as Sentry from '@sentry/react-native'
import { registerRootComponent } from 'expo'

import { APP_VARIANT } from './src/app-variant'

// Nessie Family is drawn by native code alone (FamilyApp mounts one native
// view), so its entry never loads App, the host of the web view.
const Root = APP_VARIANT.id === 'family'
  ? (require('./FamilyApp') as typeof import('./FamilyApp')).default
  : (require('./App') as typeof import('./App')).default

// registerRootComponent calls AppRegistry.registerComponent('main', () => Root)
// and sets up the Expo environment for both native and web entry points.
registerRootComponent(Sentry.wrap(Root))
