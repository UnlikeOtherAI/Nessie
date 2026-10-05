import { useEffect, useState } from 'react'
import { useUoaBillingCredits } from '../../../facades/billing/hooks'
import { NATIVE_APP_FOREGROUND_EVENT } from '../../../lib/native-app-foreground'
import { isReactNativeWebView } from '../../../lib/native-shell'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

type NativeForegroundWindow = Window & { __nessieNativeAppForeground?: boolean }

const readNativeForeground = (): boolean => !isReactNativeWebView()
  || (window as NativeForegroundWindow).__nessieNativeAppForeground === true

const PollBillingAttention = () => {
  useUoaBillingCredits({ pollForAttention: true })
  return null
}

/** Keep the existing scoped credits query current while a signed-in shell is active. */
export const BillingAttentionRefresh = () => {
  const { me } = useAuthSession()
  const [nativeForeground, setNativeForeground] = useState(readNativeForeground)

  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const onForeground = (event: Event) => {
      setNativeForeground((event as CustomEvent<unknown>).detail === true)
    }
    window.addEventListener(NATIVE_APP_FOREGROUND_EVENT, onForeground)
    return () => window.removeEventListener(NATIVE_APP_FOREGROUND_EVENT, onForeground)
  }, [])

  return me?.auth.providerType === 'uoa' && nativeForeground ? <PollBillingAttention /> : null
}
