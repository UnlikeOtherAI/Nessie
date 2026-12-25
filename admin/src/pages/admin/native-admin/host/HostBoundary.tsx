import { Component, type ReactNode } from 'react'

/** A controller that throws leaves a screen that says so and can be tried again. */
export class HostBoundary extends Component<{
  children: ReactNode; report: (error: unknown) => void; fallback: (retry: () => void) => ReactNode
}, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch(error: unknown) {
    this.props.report(error)
  }

  override render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children
  }
}
