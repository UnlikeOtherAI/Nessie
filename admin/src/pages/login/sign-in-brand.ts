import { useTenantHost } from '../../facades/team/tenant-host'
import { nativeInterfaceApp } from '../../lib/native-shell'
import { signInBrandOf, type SignInBrand } from '../../lib/sign-in-brand'

/** The sign-in screen's brand for the address this page was opened on, or the installed app showing it. */
export const useSignInBrand = (): SignInBrand => signInBrandOf(useTenantHost().data, nativeInterfaceApp())
