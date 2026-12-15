import { Component, type ReactNode } from 'react'
import { Button, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { reportMobileFault } from '../lib/error-reporting'

export const MobileRecoveryView = ({ onRetry }: { onRetry: () => void }): React.JSX.Element => (
  <SafeAreaView style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 24 }}>
    <Text>Nessie couldn’t load.</Text>
    <Button title="Try again" onPress={onRetry} />
  </SafeAreaView>
)

export class MobileRecoveryBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error): void {
    reportMobileFault('render_crash', error)
  }

  render(): ReactNode {
    if (this.state.failed) return <MobileRecoveryView onRetry={() => this.setState({ failed: false })} />
    return this.props.children
  }
}
