import type { AuthorizedActionContext } from '@nessie/schemas'
import type { T3EnvironmentAdmission } from './admission.js'

/** Internal current source access shared by real credential and actor admissions.
 * Not a principal/token or an exported authority constructor. Only consumers of
 * the sealed operation obtain this after revalidating the original authority.
 */
export type T3OperationSourceAccess = {
  actor: AuthorizedActionContext
  admissions: readonly T3EnvironmentAdmission[]
}
