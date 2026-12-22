import { useEffect, useState, useSyncExternalStore } from 'react'
import { isReactNativeWebView } from '../../lib/native-shell'
import {
  nativeChromeSuspended,
  subscribeNativeChromeSuspended,
  webLayerOpen,
} from '../../navigation/full-bleed-layers'

export type NativeCreationAction = 'project' | 'channel' | 'message' | 'agent' | 'ticket'

// The wire name stays `__nessieCreateFromPhoneMenu`: installed shells speak
// it, and the control it drives is no longer phone-only.
type NativeCreationWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieCreateFromPhoneMenu?: (action: NativeCreationAction) => void
  __nessieCreateChannelForProject?: (projectId: string) => void
}

/**
 * Which optional rows the native sheet may draw, and whether a web dialog
 * covers the page (`suspended`), when the floating control would sit on top of
 * the dialog's fields and act on a list the reader cannot see. `dialog` says
 * that the layer is the page's own, so an app that shows a native screen lets
 * the page through; a screen or sheet the app drew suspends the control but
 * leaves nothing of the page to show. A shell that
 * never hears it — an installed build against an admin that predates Ticket —
 * draws no Ticket row, which is right: that admin's handler would ignore it.
 */
export const NATIVE_CREATION_OPTIONS_MESSAGE_TYPE = 'nessie:creation-options'

type NativeCreationBridgeProps = {
  onCreateAgent: () => void
  onCreateChannel: (target?: { projectId?: string }) => void
  onCreateMessage: () => void
  onCreateProject?: () => void
  /** Absent when the person has no project to put a ticket in. */
  onCreateTicket?: () => void
}

const postCreationOptions = (
  target: NativeCreationWindow,
  options: { dialog: boolean; project: boolean; suspended: boolean; ticket: boolean },
): void => {
  target.ReactNativeWebView?.postMessage(
    JSON.stringify({ ...options, type: NATIVE_CREATION_OPTIONS_MESSAGE_TYPE }),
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
        onCreateProject?.()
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
    target.__nessieCreateChannelForProject = (projectId) => {
      if (typeof projectId === 'string' && projectId) onCreateChannel({ projectId })
    }
    return () => {
      delete target.__nessieCreateFromPhoneMenu
      delete target.__nessieCreateChannelForProject
    }
  }, [onCreateAgent, onCreateChannel, onCreateMessage, onCreateProject, onCreateTicket])

  const offersProject = Boolean(onCreateProject)
  const offersTicket = Boolean(onCreateTicket)
  // The same count of open modals that retires the iPad's list column
  // (`full-bleed-layers.ts`): while a dialog is up, the control stands down.
  const [suspended, setSuspended] = useState(nativeChromeSuspended)
  useEffect(() => subscribeNativeChromeSuspended(setSuspended), [])
  const dialog = useSyncExternalStore(subscribeNativeChromeSuspended, webLayerOpen)
  useEffect(() => {
    if (!isReactNativeWebView()) return
    postCreationOptions(window as NativeCreationWindow, {
      dialog, project: offersProject, suspended, ticket: offersTicket,
    })
  }, [dialog, offersProject, offersTicket, suspended])
  // Leaving the shell (sign-out) takes the row with it.
  useEffect(() => () => {
    if (isReactNativeWebView()) {
      postCreationOptions(window as NativeCreationWindow, {
        dialog: false, project: false, suspended: false, ticket: false,
      })
    }
  }, [])

  return null
}
