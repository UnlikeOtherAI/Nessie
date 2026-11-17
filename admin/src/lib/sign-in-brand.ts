import type { TenantHost } from './tenant-host'

/**
 * Whose doorway the sign-in screen is. The family address
 * (`family.nessie.works/app`) is Nessie Family's: its own logo, welcome lines
 * and languages, and nothing about work teams. Every other address is
 * Nessie's. The layout, the button and the sign-in itself are the same.
 */
export type SignInBrand = 'work' | 'family'

export const signInBrandOf = (host: TenantHost | undefined): SignInBrand =>
  host?.kind === null && host.interfaceApp?.interface === 'family' ? 'family' : 'work'

/** How many welcome lines the `family-sign-in` catalogue holds, numbered from 01. */
export const FAMILY_SIGN_IN_HEADLINES = 20
