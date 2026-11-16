import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../navigation/redirect'

/**
 * Existing saved-key links keep their filters inside Security. A `scope` an
 * older link carried is dropped: Keys is the working team's page, with no
 * choice of whose.
 */
export const SecurityKeysRedirect = () => {
  const { pathname, search } = useLocation()
  const redirect = useRedirect()
  useEffect(() => {
    const params = new URLSearchParams(search)
    params.set('tab', 'keys')
    params.delete('scope')
    redirect(`${pathname.replace(/\/keys$/, '/security')}?${params}`)
  }, [pathname, redirect, search])
  return null
}
