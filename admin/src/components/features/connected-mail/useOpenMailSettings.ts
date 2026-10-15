import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

import {
  connectedMailSettingsPath,
  type MailSettingsTarget,
} from '../../../facades/mail/settings-path'

/**
 * Opens where a connected mail account is managed: a person's own on Connected
 * accounts, a shared mailbox on Company connections. Both open its one account detail. The
 * press is the navigation, so it pushes like any other link.
 */
export const useOpenMailSettings = (): ((account: MailSettingsTarget) => void) => {
  const navigate = useNavigate()
  return useCallback((account: MailSettingsTarget) => {
    void navigate(connectedMailSettingsPath(account))
  }, [navigate])
}
