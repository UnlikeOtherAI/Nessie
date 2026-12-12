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
    src={`${getBaseUrl()}/api/v1/identity/brand/logo`}
  />
)

/**
 * The family address's mark: the Nessie Family logo, name included, so the
 * screen writes no product name beside it. The sign-in surface is always
 * light, which is the logo's dark-lettered form.
 */
export const FamilyLoginLogo = ({ name }: { name: string }) => (
  <img alt={name} className="signin-wordmark-lockup" height={341} src="/family/logo/lockup-light.webp" width={1024} />
)
