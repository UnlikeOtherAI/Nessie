import { useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

/** The package owns its file selection, so another document cannot inherit it. */
export const wireframeFileTarget = (location: { pathname: string; search: string; hash: string },
  packageId: string, path: string, pathname = location.pathname) => {
  const search = new URLSearchParams(location.search)
  search.set('wfPackage', packageId)
  search.set('wfFile', path)
  return { pathname, search: `?${search}`, hash: location.hash }
}

export const useWireframeFileRoute = (packageId: string) => {
  const location = useLocation()
  const open = useOpenRoute()
  const search = new URLSearchParams(location.search)
  const path = search.get('wfPackage') === packageId ? search.get('wfFile') ?? undefined : undefined
  const select = useCallback((file: string, pathname?: string) => {
    void open(wireframeFileTarget(location, packageId, file, pathname))
  }, [location, open, packageId])
  return { location, path, select }
}

/** Fullscreen travels in the address, so it survives opening a sibling package. */
export const isWireframeFullscreen = (search: string) => new URLSearchParams(search).get('wfFullscreen') === '1'

export const wireframeFullscreenTarget = (
  location: { pathname: string; search: string; hash: string }, on: boolean,
) => {
  const search = new URLSearchParams(location.search)
  if (on) search.set('wfFullscreen', '1')
  else search.delete('wfFullscreen')
  const text = search.toString()
  return { pathname: location.pathname, search: text ? `?${text}` : '', hash: location.hash }
}
