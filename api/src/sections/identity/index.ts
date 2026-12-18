import { registerAccessCheckRoutes } from '../../routes/access-check.js'
import { registerAccountRoutes } from '../../routes/accounts.js'
import { registerAuthRoutes } from '../../routes/auth.js'
import { registerAutomaticMembershipRoutes } from '../../routes/automatic-membership.js'
import { registerCustomThemeRoutes } from '../../routes/custom-themes.js'
import { registerHomepageRegionRoutes } from '../../routes/homepage-region.js'
import { registerMemberAgentHoursRoutes } from '../../routes/member-agent-hours.js'
import { registerMemberGuidanceRoutes } from '../../routes/member-guidance.js'
import { registerMemberSupervisionRoutes } from '../../routes/member-supervision.js'
import { registerNessieHelpRoute } from '../../routes/nessie-help.js'
import { registerOrganizationMembersRoutes } from '../../routes/organization-members.js'
import { registerOrganizationOwnershipRoutes } from '../../routes/organization-ownership.js'
import { registerOrganizationRoutes } from '../../routes/organizations.js'
import { registerPeopleRoutes } from '../../routes/people.js'
import { registerPresenceRoutes } from '../../routes/presence.js'
import { registerProfileAvatarRoutes } from '../../routes/profile-avatar.js'
import { registerProjectGuestRoutes } from '../../routes/project-guests.js'
import { registerSafeguardingRoutes } from '../../routes/safeguarding.js'
import { registerStatusRoutes } from '../../routes/statuses.js'
import { registerTeamAvatarRoutes } from '../../routes/team-avatar.js'
import { registerTeamInvitationAcceptanceRoute } from '../../routes/team-invitations.js'
import { registerTeamMembersRoutes } from '../../routes/team-members.js'
import { registerTeamProvisioningRoutes } from '../../routes/team-provisioning.js'
import { registerTeamSectionAccess } from '../../routes/team-section-access.js'
import { registerTeamRoutes } from '../../routes/teams.js'
import { registerUoaDirectoryWebhook } from '../../routes/uoa-directory-webhook.js'
import { registerUoaRevocationRoutes } from '../../routes/uoa-revocations.js'
import { registerUserBySubjectRoute } from '../../routes/user-by-subject.js'
import { registerLocalUserDirectoryRoute } from '../../routes/user-directory.js'
import { registerUserRoutes } from '../../routes/users.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'memories'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, memories } = context
  registerHomepageRegionRoutes(app, deps.landingOrigins)
  registerAuthRoutes(app, deps)
  registerAccountRoutes(app, deps)
  registerAccessCheckRoutes(app, deps)
  registerUserRoutes(app, deps)
  registerStatusRoutes(app, deps)
  registerPresenceRoutes(app, deps)
  registerOrganizationRoutes(app, deps)
  registerOrganizationMembersRoutes(app, deps)
  registerOrganizationOwnershipRoutes(app, deps)
  registerUoaDirectoryWebhook(app, deps)
  registerUserBySubjectRoute(app, deps)
  registerLocalUserDirectoryRoute(app, deps)
  registerPeopleRoutes(app, deps)
  registerNessieHelpRoute(app, deps)
  registerMemberSupervisionRoutes(app, { ...deps, memories })
  registerSafeguardingRoutes(app, deps)
  registerMemberGuidanceRoutes(app, deps)
  registerMemberAgentHoursRoutes(app, deps)
  registerAutomaticMembershipRoutes(app, deps)
  registerTeamAvatarRoutes(app, deps)
  registerProfileAvatarRoutes(app, deps)
  registerTeamMembersRoutes(app, deps)
  registerProjectGuestRoutes(app, deps)
  registerTeamSectionAccess(app, deps)
  registerTeamProvisioningRoutes(app, deps)
  registerTeamInvitationAcceptanceRoute(app, deps)
  registerTeamRoutes(app, deps)
  registerCustomThemeRoutes(app, deps)
  registerUoaRevocationRoutes(app, deps)
}
