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
