import { useTenantHost } from '../../facades/team/tenant-host'
import { signInBrandOf, type SignInBrand } from '../../lib/sign-in-brand'

/** The sign-in screen's brand for the address this page was opened on. */
export const useSignInBrand = (): SignInBrand => signInBrandOf(useTenantHost().data)
