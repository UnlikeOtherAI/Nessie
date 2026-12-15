import { useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../../navigation/redirect'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

/** Linkable in-page state, shared by store cards and the listing page. */
export const useInstallDialogRoute = (slug: string | undefined) => {
  const location = useLocation()
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const target = useCallback((next: boolean) => {
    const params = new URLSearchParams(location.search)
    if (next && slug) params.set('install', slug)
    else if (params.get('install') === slug) params.delete('install')
    return { pathname: location.pathname, search: params.toString(), hash: location.hash }
  }, [location, slug])
  const setOpen = useCallback((next: boolean) =>
    navigate(target(next), { replace: true, state: location.state }), [location.state, navigate, target])
  const openFromIntent = useCallback(() => {
    if (slug) redirect(target(true), { state: location.state })
  }, [location.state, redirect, slug, target])
  return [Boolean(slug && new URLSearchParams(location.search).get('install') === slug), setOpen, openFromIntent] as const
}
