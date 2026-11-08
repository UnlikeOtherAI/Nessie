import { T3EnvironmentError, t3AuthFailure } from '@nessie/executor-manage'

/** Use the credential owner's original error codec only for credential failures.
 * Source/lane/admission outages must not tell the original client to discard a
 * valid credential. Unknown failures remain a sanitized transport failure.
 */
export const t3GatewayCredentialFailure = (error: unknown) => {
  if (!(error instanceof T3EnvironmentError)) return undefined
  switch (error.code) {
    case 'T3_ENVIRONMENT_CREDENTIAL_INVALID':
    case 'T3_ENVIRONMENT_CREDENTIAL_REVOKED':
    case 'T3_ENVIRONMENT_CREDENTIAL_CONSUMED':
    case 'T3_ENVIRONMENT_PROOF_MISMATCH':
    case 'T3_ENVIRONMENT_PROOF_REPLAY':
    case 'T3_ENVIRONMENT_AUTHORITY_CHANGED':
    case 'T3_ENVIRONMENT_SCOPE_DENIED':
    case 'T3_ENVIRONMENT_REQUEST_INVALID':
      return t3AuthFailure(error)
    default:
      return undefined
  }
}
