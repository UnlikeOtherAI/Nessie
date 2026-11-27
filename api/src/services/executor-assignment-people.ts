import { prepareExecutorAssignmentRoster } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'

/** Share canonical target admission with the assistant, using the API's fresh roster transport. */
export const prepareExecutorAssignmentPeople = (
  deps: Pick<RouteDeps, 'prisma' | 'uoaIdentityDirectory'>, actor: AuthorizedActionContext,
): ReturnType<typeof prepareExecutorAssignmentRoster> =>
  prepareExecutorAssignmentRoster(deps.prisma, actor, input => deps.uoaIdentityDirectory.listCurrent(input))
