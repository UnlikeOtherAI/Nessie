import { useCallback, useEffect, useRef, useState } from 'react'
import type { NativeShellMessage } from '../lib/native-shell-message'
import { isNativeLocale, nativeCopyFor, persistNativeLocale, readNativeLocale, type NativeLocale } from './native'

/** The current page's locale outranks the asynchronous cached preference. */
export const useNativeLocale = () => {
  const [locale, setLocale] = useState<NativeLocale>('en-GB')
  const [ready, setReady] = useState(false)
  const receivedFromPage = useRef(false)
  useEffect(() => {
    void readNativeLocale().then((stored) => {
      if (!receivedFromPage.current) setLocale(stored)
      setReady(true)
    })
  }, [])
  const receive = useCallback((message: NativeShellMessage): void => {
    if (message.type !== 'nessie:account' && message.type !== 'nessie:locale') return
    if (!isNativeLocale(message.language)) return
    receivedFromPage.current = true
    setLocale(message.language)
    setReady(true)
    persistNativeLocale(message.language)
  }, [])
  return { locale, copy: nativeCopyFor(locale), ready, receive }
}
