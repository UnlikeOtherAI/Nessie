import { getBaseUrl } from '../../lib/api-client'

/** The sign-in screen's mark: the deployment's logo, or Nessie's when it cannot load. */
export const LoginLogo = () => (
  <img
    alt=""
    className="signin-wordmark-mark"
    onError={(event) => {
      const img = event.currentTarget
      if (img.src.endsWith('/icon-1024.png')) return
      img.src = '/icon-1024.png'
    }}
    src={`${getBaseUrl()}/api/brand/logo`}
  />
)
