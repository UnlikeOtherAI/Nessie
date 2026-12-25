import { SafeAreaProvider } from 'react-native-safe-area-context'

// Loaded when it is first drawn, not when this file is: the entry registers the app before the core's own modules run.
const Shell = (): React.JSX.Element => {
  const { CoreShell } = require('./src/core/navigation/CoreShell') as
    typeof import('./src/core/navigation/CoreShell')
  return <CoreShell />
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  )
}
