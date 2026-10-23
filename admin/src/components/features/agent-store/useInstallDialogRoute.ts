import { useCallback, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useRedirect } from '../../../navigation/redirect'
import { useTabParam } from '../../../navigation/useTabParam'

/** Linkable in-page state, shared by store cards and the listing page. */
export const useInstallDialogRoute = (slug: string | undefined) => {
  const options = useMemo(() => slug ? [slug] : [], [slug])
  const [selected, select] = useTabParam('install', options, '')
  const location = useLocation()
  const redirect = useRedirect()
  const setOpen = useCallback((next: boolean) => select(next && slug ? slug : ''), [select, slug])
  const openFromIntent = useCallback(() => {
    if (!slug) return
    const params = new URLSearchParams(location.search)
    params.set('install', slug)
    redirect({ pathname: location.pathname, search: params.toString(), hash: location.hash }, {
      state: location.state,
    })
  }, [location, redirect, slug])
  return [Boolean(slug && selected === slug), setOpen, openFromIntent] as const
}
