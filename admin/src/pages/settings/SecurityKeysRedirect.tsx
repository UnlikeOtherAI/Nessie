import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../navigation/redirect'

/** Security for the context an older address belongs to: Admin's, or Your settings'. */
const securityHome = (pathname: string): string =>
  pathname.startsWith('/admin/') ? '/admin/security' : '/settings/security'

/**
 * Existing saved-key links keep their filters inside Security. A `scope` an
 * older link carried is dropped: Access keys is one list, with no choice of
 * whose keys to show.
 */
export const SecurityKeysRedirect = () => {
  const { pathname, search } = useLocation()
  const redirect = useRedirect()
  useEffect(() => {
    const params = new URLSearchParams(search)
    params.set('tab', 'keys')
    params.delete('scope')
    redirect(`${securityHome(pathname)}?${params}`)
  }, [pathname, redirect, search])
  return null
}

/**
 * Admin once kept a personal copy of Security beside the organisation's
 * (`/admin/personal/security`). There is one page now, so the old address
 * opens it with whatever it carried.
 */
export const PersonalSecurityRedirect = () => {
  const { hash, search, state } = useLocation()
  const redirect = useRedirect()
  useEffect(() => {
    redirect({ hash, pathname: '/admin/security', search }, { state })
  }, [hash, redirect, search, state])
  return null
}
