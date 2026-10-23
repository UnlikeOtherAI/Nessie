import { useCallback } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

/** Both store cards and listing pages keep the same modal owner in the URL. */
export const useInstallDialogRoute = (slug: string | undefined) => {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const open = Boolean(slug && params.get('install') === slug)
  const setOpen = useCallback((next: boolean) => {
    setParams((current) => {
      const result = new URLSearchParams(current)
      if (next && slug) result.set('install', slug)
      else if (result.get('install') === slug) result.delete('install')
      return result
    }, { replace: true, state })
  }, [setParams, slug, state])
  return [open, setOpen] as const
}
