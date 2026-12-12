import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { NativeConnectionRecovery } from '../../src/components/NativeConnectionRecovery'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../../src/components/native-shell-presentation'
import { type NativeBootRecovery, useNativeBootRecovery } from '../../src/lib/use-native-boot-recovery'
import { nativeAppCopy } from '../../src/lib/native-app-copy'
import en from '../../src/i18n/locales/en-GB/native.json'
import de from '../../src/i18n/locales/de/native.json'

declare global {
  interface Window { recovery: NativeBootRecovery }
}

const Fixture = (): React.JSX.Element => {
  const currentPath = useRef<string | null>('/channels/example?view=files#message')
  const recovery = useNativeBootRecovery(currentPath)
  useEffect(() => {
    Object.assign(window, { recovery })
  }, [recovery])
  const parameters = new URLSearchParams(location.search)
  const copy = nativeAppCopy(parameters.has('de') ? de : en, parameters.has('family') ? 'Nessie Family' : 'Nessie')
  const presentation = parameters.has('light') ? {
    ...DEFAULT_NATIVE_SHELL_PRESENTATION,
    background: '#f9f6f0', pageOwnsChrome: true, phoneText: '#27231f', phoneTextMuted: '#74665b',
  } : DEFAULT_NATIVE_SHELL_PRESENTATION
  return (
    <div style={{ height: '100dvh', position: 'relative' }}>
      {recovery.loadState === 'unavailable' || recovery.loadState === 'retrying' ? (
        <NativeConnectionRecovery copy={copy.connection}
          onRetry={recovery.fullRefreshWebView} presentation={presentation}
          retrying={recovery.loadState === 'retrying'} />
      ) : <div data-state={recovery.loadState}>{recovery.loadState}</div>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
