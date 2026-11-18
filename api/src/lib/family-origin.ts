import {
  INTERFACE_APP_BASE_PATH, INTERFACE_NATIVE_APP_SCHEMES, nativeSignInCallbackUrl, type InterfaceApp, type TeamInterface,
} from '@nessie/schemas'

/**
 * `NESSIE_FAMILY_ORIGIN`: the one address every family uses, e.g.
 * `https://family.nessie.works`. The family website is that host's root and
 * the app is its `/app` folder; a family has no tenant host of its own
 * (docs/standards/team-hosts.md, "A family has no address of its own").
 * Unset means this deployment gives families no address at all.
 *
 * It must be a bare origin: https, or http on `localhost` and `*.localhost`
 * for development. Anything else is a configuration error, refused at start
 * (`assertFamilyOriginConfigured`), because a mistyped value would silently
 * widen CORS and the sign-in redirect list to whatever it names.
 *
 * Read from the environment where it is needed, like the team base domain
 * (`team-host-base-domain.ts`): the signed sign-in config, the exchange that
 * follows it and the routes must agree on it, and none of them shares deps.
 */
const ENV = 'NESSIE_FAMILY_ORIGIN'

const isDevelopmentHost = (hostname: string): boolean =>
  hostname === 'localhost' || hostname.endsWith('.localhost')

const parseFamilyOrigin = (raw: string | undefined): string | undefined | Error => {
  const value = raw?.trim()
  if (!value) return undefined
  if (!URL.canParse(value)) return new Error(`${ENV} is not a URL`)
  const url = new URL(value)
  if (url.origin !== value.replace(/\/$/, '').toLowerCase() || url.username || url.password) {
    return new Error(`${ENV} must be a bare origin such as https://family.example.com`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isDevelopmentHost(url.hostname))) {
    return new Error(`${ENV} must use https`)
  }
  return url.origin
}

/** The configured family origin, or undefined when this deployment has none. */
export const readFamilyOrigin = (): string | undefined => {
  const parsed = parseFamilyOrigin(process.env[ENV])
  return parsed instanceof Error ? undefined : parsed
}

/** Refuse to start with a family origin that is set but not a bare origin. */
export const assertFamilyOriginConfigured = (): void => {
  const parsed = parseFamilyOrigin(process.env[ENV])
  if (parsed instanceof Error) throw parsed
}

/** Where the app of a team with this interface lives, when the interface has an address of its own. */
export const interfaceAppUrl = (teamInterface: TeamInterface): string | null => {
  const origin = teamInterface === 'family' ? readFamilyOrigin() : undefined
  return origin ? `${origin}${INTERFACE_APP_BASE_PATH}` : null
}

/**
 * The sign-in of the app a team with this interface lives in, when that app
 * has an address of its own: a registered redirect, so it is also where an
 * invitation to such a team returns once accepted.
 */
export const interfaceSignInRedirectUrl = (teamInterface: TeamInterface): string | null => {
  const app = interfaceAppUrl(teamInterface)
  return app ? `${app}/login` : null
}

/** The sign-in a browser on the family address returns to: a registered redirect of its own. */
export const familySignInRedirectUrl = (): string | null => interfaceSignInRedirectUrl('family')

/**
 * The Nessie Family app's sign-in return, `nessie-family://auth/callback`.
 * Registered only where families have an address, as the family web sign-in
 * is: the app loads that address and signs in from it.
 */
export const familyNativeSignInRedirectUrl = (): string | null => {
  const scheme = INTERFACE_NATIVE_APP_SCHEMES.family
  return scheme && interfaceAppUrl('family') ? nativeSignInCallbackUrl(scheme) : null
}

/**
 * The interface whose own address a hostname is, compared exactly (one
 * hostname, no suffix test), so `evil-family.nessie.works` and
 * `family.nessie.works.evil.test` are ordinary hosts.
 */
export const interfaceAppOfHost = (host: string): InterfaceApp | null => {
  const origin = readFamilyOrigin()
  if (!origin) return null
  const hostname = host.trim().toLowerCase().replace(/\.+$/, '').split(':')[0] ?? ''
  return hostname === new URL(origin).hostname
    ? { interface: 'family', basePath: INTERFACE_APP_BASE_PATH }
    : null
}
