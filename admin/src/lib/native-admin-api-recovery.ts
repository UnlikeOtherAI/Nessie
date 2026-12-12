import { ApiClientError } from '@nessie/client-core'
import { checkNativeAdminUpdateAfterApiFailure } from './native-admin-cache'

/** Authentication, permissions, validation and cancelled reads keep their existing recovery. */
export const isAdminApiLoadFailure = (error: unknown): boolean => {
  if (error instanceof ApiClientError) {
    return error.code === 'INVALID_RESPONSE' || error.status === 404 || error.status === 426 || error.status >= 500
  }
  return error instanceof TypeError || error instanceof SyntaxError
    || (error instanceof Error && error.name === 'ZodError')
}

export const recoverNativeAdminApiFailure = (error: unknown): void => {
  if (isAdminApiLoadFailure(error)) checkNativeAdminUpdateAfterApiFailure()
}
