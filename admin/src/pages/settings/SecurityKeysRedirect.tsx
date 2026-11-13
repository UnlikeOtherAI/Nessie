import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../navigation/redirect'

/** Existing saved-key links retain their scope and filters inside Security. */
export const SecurityKeysRedirect = () => {
  const { pathname, search } = useLocation()
  const redirect = useRedirect()
  useEffect(() => {
    const params = new URLSearchParams(search)
    params.set('tab', 'keys')
    redirect(`${pathname.replace(/\/keys$/, '/security')}?${params}`)
  }, [pathname, redirect, search])
  return null
}
