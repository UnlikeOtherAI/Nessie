import { useCallback, useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useConsumedIntents } from '../../../navigation/intent'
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

const INSTALL_INTENT = ['add'] as const

export function useListingInstallRoute(slug: string | undefined) {
  const [installOpen, setInstallOpen, openInstallFromIntent] = useInstallDialogRoute(slug)
  // Consume the legacy instruction first, then retain the modal as route state
  // so an account-setup detour can return to the same install form.
  const addIntent = useConsumedIntents(INSTALL_INTENT)
  const handledAdd = useRef(-1)
  useEffect(() => {
    if (addIntent.values.add !== 'true' || addIntent.pending || handledAdd.current === addIntent.serial) return
    handledAdd.current = addIntent.serial
    openInstallFromIntent()
  }, [addIntent, openInstallFromIntent])

  return [installOpen, setInstallOpen] as const
}
