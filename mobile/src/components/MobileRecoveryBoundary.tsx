import { Component, type ReactNode } from 'react'
import { Button, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNativeLocale } from '../i18n/use-native-locale'
import type { NativeCopy } from '../i18n/native'
import { reportMobileFault } from '../lib/error-reporting'

type RecoveryProps = { onRetry: () => void; copy?: NativeCopy['recovery'] }

export const MobileRecoveryView = ({ onRetry, copy }: RecoveryProps): React.JSX.Element => {
  const cached = useNativeLocale().copy.recovery
  const { title, retry } = copy ?? cached
  return (
    <SafeAreaView style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 24 }}>
      <Text accessibilityRole="alert">{title}</Text>
      <Button title={retry} onPress={onRetry} />
    </SafeAreaView>
  )
}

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
