const webOrigin = 'https://nessie.works'
const appOrigin = 'https://app.nessie.works'

/** A shared program link carries only the request. A tenant link already names its team. */
export const programHandoffLocation = ({ origin, pathname, search }: Pick<Location, 'origin' | 'pathname' | 'search'>) => {
  if (pathname !== '/settings/security' || (origin !== webOrigin && origin !== appOrigin)) return null
  const params = new URLSearchParams(search)
  const request = params.get('authorize')
  if (!request || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(request) || params.has('browser')) return null
  const path = `${pathname}?authorize=${request}`
  return { launch: origin === webOrigin, appUrl: appOrigin + path, retryUrl: webOrigin + path, browserUrl: webOrigin + path + '&browser=1' }
}
