import { useEffect, useState } from 'react'
import { isReactNativeWebView } from '../../lib/native-shell'
import {
  nativeChromeSuspended,
  subscribeNativeChromeSuspended,
} from '../../navigation/full-bleed-layers'
import { NEW_WEBSITE_PATH } from '../../navigation/knowledge-document-path'
import { useOpenRoute } from '../../navigation/useOpenRoute'

export type NativeCreationAction = 'project' | 'channel' | 'message' | 'website' | 'agent' | 'ticket'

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
 * the dialog's fields and act on a list the reader cannot see. A shell that
 * never hears of a row — an installed build against an admin that predates
 * Ticket or Website — does not draw it, which is right: that admin's handler
 * would ignore it.
 */
export const NATIVE_CREATION_OPTIONS_MESSAGE_TYPE = 'nessie:creation-options'

type NativeCreationBridgeProps = {
  /** False for a guest, who has no documents of the team to put a website in. */
  offersWebsite: boolean
  onCreateAgent: () => void
  onCreateChannel: (target?: { projectId?: string }) => void
  onCreateMessage: () => void
  onCreateProject?: () => void
  /** Absent when the person has no project to put a ticket in. */
  onCreateTicket?: () => void
}

const postCreationOptions = (
  target: NativeCreationWindow,
  options: { project: boolean; suspended: boolean; ticket: boolean; website: boolean },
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
  offersWebsite,
  onCreateAgent,
  onCreateChannel,
  onCreateMessage,
  onCreateProject,
  onCreateTicket,
}: NativeCreationBridgeProps) => {
  const openRoute = useOpenRoute()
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
      } else if (action === 'website') {
        void openRoute(NEW_WEBSITE_PATH)
      }
    }
    target.__nessieCreateChannelForProject = (projectId) => {
      if (typeof projectId === 'string' && projectId) onCreateChannel({ projectId })
    }
    return () => {
      delete target.__nessieCreateFromPhoneMenu
      delete target.__nessieCreateChannelForProject
    }
  }, [onCreateAgent, onCreateChannel, onCreateMessage, onCreateProject, onCreateTicket, openRoute])

  const offersProject = Boolean(onCreateProject)
  const offersTicket = Boolean(onCreateTicket)
  // The same count of open modals that retires the iPad's list column
  // (`full-bleed-layers.ts`): while a dialog is up, the control stands down.
  const [suspended, setSuspended] = useState(nativeChromeSuspended)
  useEffect(() => subscribeNativeChromeSuspended(setSuspended), [])
  useEffect(() => {
    if (!isReactNativeWebView()) return
    postCreationOptions(window as NativeCreationWindow, {
      project: offersProject, suspended, ticket: offersTicket, website: offersWebsite,
    })
  }, [offersProject, offersTicket, offersWebsite, suspended])
  // Leaving the shell (sign-out) takes the row with it.
  useEffect(() => () => {
    if (isReactNativeWebView()) {
      postCreationOptions(window as NativeCreationWindow, {
        project: false, suspended: false, ticket: false, website: false,
      })
    }
  }, [])

  return null
}
