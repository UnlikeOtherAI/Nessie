import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'

/**
 * Whether the reader may change the team's templates: a channel's manager,
 * or an organisation owner or admin (docs/standards/outreach.md →
 * "Templates"). Everybody else reads them. The server decides; this only
 * keeps the page from offering a button it would refuse.
 */
export const useTemplateWriter = (): boolean => {
  const isAdmin = useIsOrganizationAdmin()
  const endpoints = useCommsEndpoints()
  return isAdmin || (endpoints.data?.endpoints ?? []).some((endpoint) => endpoint.canManage)
}
