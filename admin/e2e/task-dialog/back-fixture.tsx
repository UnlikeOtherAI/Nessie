import { useEffect, useRef } from 'react'
import { useLocalBackSnapshot } from '../../src/navigation/LocalBackContext'

/**
 * What the phone header Back does: read the one local Back registry and invoke
 * its active owner. Every overlay registers there with its kind's priority, so
 * the runner can ask who owns Back and press it without a shell around the
 * dialog.
 */
export const BackProbe = () => {
  const snapshot = useLocalBackSnapshot()
  const latest = useRef(snapshot)
  latest.current = snapshot
  useEffect(() => {
    Object.assign(window, {
      taskDialogBack: {
        active: () => latest.current?.active?.id ?? null,
        press: () => {
          const owner = latest.current?.active
          owner?.onBack()
          return owner?.id ?? null
        },
      },
    })
  }, [])
  return null
}

