import { reportMobileFault } from './error-reporting'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PushInbox } from './push-inbox'
import {
  subscribeToPushNavigation,
  takeInitialPushNavigationPath,
} from './push-notifications'

type Input = {
  cachePushPath: (path: string) => void
  defer: boolean
}

export type NativePushNavigation = {
  initialPushPathResolved: boolean
  pendingPushPath: string | null
  acknowledgePushPath: (path: string) => boolean
  replayPendingPushPath: () => string | null
}

/**
 * Caches a notification route until the WebView's React router reports that it
 * has reached that exact path. Direct injection during a cold start is racy:
 * the router can initialise its default Personal Assistant route afterward.
 */
export const useNativePushNavigation = ({ cachePushPath, defer }: Input): NativePushNavigation => {
  const [initialPushPathResolved, setInitialPushPathResolved] = useState(false)
  const [pendingPushPath, setPendingPushPath] = useState<string | null>(null)
  const initialPushPathResolvedRef = useRef(false)
  const [inbox] = useState(() => new PushInbox())

  useLayoutEffect(() => {
    const path = inbox.hold(defer)
    if (path) {
      setPendingPushPath(path)
      cachePushPath(path)
    }
  }, [cachePushPath, defer, inbox])

  const replayPendingPushPath = useCallback((): string | null => {
    const path = inbox.replay()
    if (path) cachePushPath(path)
    return path
  }, [cachePushPath, inbox])

  const acknowledgePushPath = useCallback((path: string): boolean => {
    if (!inbox.acknowledge(path)) return false
    setPendingPushPath(null)
    return true
  }, [inbox])

  useEffect(() => {
    const resolveInitialPushPath = (path: string | null): void => {
      if (initialPushPathResolvedRef.current) return
      initialPushPathResolvedRef.current = true
      if (path) setPendingPushPath(inbox.receive(path))
      setInitialPushPathResolved(true)
    }
    const receivePushPath = (path: string): void => {
      if (!initialPushPathResolvedRef.current) {
        resolveInitialPushPath(path)
      } else {
        const ready = inbox.receive(path)
        setPendingPushPath(ready)
        if (ready) cachePushPath(ready)
      }
    }

    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = subscribeToPushNavigation((path) => {
        try {
          receivePushPath(path)
        } catch (error) {
          reportMobileFault('push_navigation_failed', error)
        }
      })
    } catch (error) {
      reportMobileFault('push_navigation_failed', error)
    }
    try {
      resolveInitialPushPath(takeInitialPushNavigationPath())
    } catch (error) {
      reportMobileFault('push_initial_read_failed', error)
      resolveInitialPushPath(null)
    }
    return () => unsubscribe?.()
  }, [cachePushPath, inbox])

  return {
    acknowledgePushPath,
    initialPushPathResolved,
    pendingPushPath: defer ? null : pendingPushPath,
    replayPendingPushPath,
  }
}
