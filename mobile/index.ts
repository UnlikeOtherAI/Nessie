import './src/lib/start-error-reporting'
import { registerRootComponent } from 'expo'

import App from './App'

// registerRootComponent calls AppRegistry.registerComponent('main', () => App)
// and sets up the Expo environment for both native and web entry points.
registerRootComponent(App)
