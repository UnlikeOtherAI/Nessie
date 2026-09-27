import { useEffect } from 'react'
import { isReactNativeWebView } from '../../lib/native-shell'

export type NativeCreationAction = 'project' | 'channel' | 'message' | 'agent' | 'ticket'

// The wire name stays `__nessieCreateFromPhoneMenu`: installed shells speak
// it, and the control it drives is no longer phone-only.
type NativeCreationWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieCreateFromPhoneMenu?: (action: NativeCreationAction) => void
}

/**
 * Which optional rows the native sheet may draw. A shell that never hears it —
 * an installed build against an admin that predates Ticket — draws none, which
 * is right: that admin's handler would ignore the row.
 */
export const NATIVE_CREATION_OPTIONS_MESSAGE_TYPE = 'nessie:creation-options'

type NativeCreationBridgeProps = {
  onCreateAgent: () => void
  onCreateChannel: () => void
  onCreateMessage: () => void
  onCreateProject: () => void
  /** Absent when the person has no project to put a ticket in. */
  onCreateTicket?: () => void
}

const postCreationOptions = (target: NativeCreationWindow, ticket: boolean): void => {
  target.ReactNativeWebView?.postMessage(
    JSON.stringify({ ticket, type: NATIVE_CREATION_OPTIONS_MESSAGE_TYPE }),
  )
}

/**
 * The native creation control — the iPhone's floating action, the iPad's over
 * its channels column — deliberately calls the same shell handlers as the
 * sidebar controls, so create permissions and dialogs remain identical.
 */
export const NativeCreationBridge = ({
  onCreateAgent,
  onCreateChannel,
  onCreateMessage,
  onCreateProject,
  onCreateTicket,
}: NativeCreationBridgeProps) => {
  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const target = window as NativeCreationWindow
    target.__nessieCreateFromPhoneMenu = (action) => {
      if (action === 'project') {
        onCreateProject()
      } else if (action === 'channel') {
        onCreateChannel()
      } else if (action === 'message') {
        onCreateMessage()
      } else if (action === 'agent') {
        onCreateAgent()
      } else if (action === 'ticket') {
        onCreateTicket?.()
      }
    }
    return () => {
      delete target.__nessieCreateFromPhoneMenu
    }
  }, [onCreateAgent, onCreateChannel, onCreateMessage, onCreateProject, onCreateTicket])

  const offersTicket = Boolean(onCreateTicket)
  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const target = window as NativeCreationWindow
    postCreationOptions(target, offersTicket)
    // Leaving the shell (sign-out) takes the row with it.
    return () => postCreationOptions(target, false)
  }, [offersTicket])

  return null
}
