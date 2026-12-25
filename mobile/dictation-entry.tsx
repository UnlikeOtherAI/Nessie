import { registerRootComponent } from 'expo'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NativeDictation } from './src/components/NativeDictation'
// This entry never imports the Nessie shell or its sign-in.
const DictationApp = () => <SafeAreaProvider><NativeDictation standalone /></SafeAreaProvider>
registerRootComponent(DictationApp)
