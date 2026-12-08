import type { OrganizationAdministrationStatus } from '../../../facades/organization/hooks'
import { AGENT_PORTRAITS_PATH } from '../../../components/features/agent-portraits/portrait-styles'
import i18n from '../../../i18n/i18n'

/**
 * Where a row on a team's Overrides tab goes. Each row opens the page that
 * owns the setting — AI models, Company connections, Keys — which shows the
 * organisation's value and the working team's together, so the row carries no
 * team: the tab is drawn only for the team the person is working in. A row
 * the viewer may not follow is greyed and says who holds the page.
 *
 * These are render gates only: every route re-resolves the caller's live role.
 */
export type SettingDoorway = { href: string } | { reason: string }

const copy = (key: string, fallback: string): string =>
  i18n.isInitialized ? i18n.t(`team.overrides.${key}`, { ns: 'settings' }) : fallback

const doorway = (path: string, isOrganizationAdmin: boolean, reason: () => string): SettingDoorway =>
  isOrganizationAdmin ? { href: path } : { reason: reason() }

/** Organisation and team model choices share the owner-or-admin gate. */
export const modelsDoorway = (isOrganizationAdmin: boolean): SettingDoorway =>
  doorway('/admin/models', isOrganizationAdmin, () =>
    copy('ownerModels', 'Only the organisation owner or admin chooses the organisation’s models.'))

/** A team's shared mailboxes and cloud browser account are managed by any owner or admin. */
export const connectionsDoorway = (isOrganizationAdmin: boolean): SettingDoorway =>
  doorway('/admin/connections', isOrganizationAdmin, () =>
    copy('adminsConnections', 'Only organisation owners and admins manage company connections.'))

/** Saving or revoking a shared key is the organisation manager's (`canManageSecretScope`). */
export const keysDoorway = (isOrganizationAdmin: boolean): SettingDoorway =>
  doorway('/admin/keys', isOrganizationAdmin, () =>
    copy('ownerKeys', 'Only the organisation owner or admin manages keys.'))

/** The organisation's and the team's default time zone are on Admin › Organisation, an owner's or admin's. */
export const timeZoneDoorway = (isOrganizationAdmin: boolean): SettingDoorway =>
  doorway('/admin/organization', isOrganizationAdmin, () =>
    copy('ownerTimeZone', 'Only organisation owners and admins set the default time zone.'))

/**
 * The portrait style is on Appearance, which everybody may open: an owner or
 * admin chooses there, and anybody else reads the style in force and whom to ask.
 */
export const portraitsDoorway = (): SettingDoorway => ({ href: AGENT_PORTRAITS_PATH })

export const documentSharingDoorway = (administration: OrganizationAdministrationStatus | undefined): SettingDoorway =>
  administration === 'allowed' ? { href: '/admin/security?tab=document-sharing' }
    : { reason: i18n.t('publicLinks.adminOnly', { ns: 'knowledgeContent' }) }

/**
 * The own-computers row opens AI models, but the policy there answers only the
 * organisation-administration standing — the sign-in provider's capability on
 * a bound organisation, which owner or admin alone is not. So the row is a
 * doorway only with that standing and otherwise greyed with the reason: never
 * a live row into a refusal. On an unbound local install the server's answer
 * already allows a local owner or admin.
 */
export const ownComputersDoorway = (
  models: SettingDoorway,
  administration: OrganizationAdministrationStatus | undefined,
): SettingDoorway => {
  if ('reason' in models || administration === 'allowed') return models
  if (administration === 'forbidden') {
    return { reason: copy('onlyOrgAdminPolicy', 'Only an organisation administrator sees or sets this policy.') }
  }
  return administration === 'unavailable'
    ? { reason: copy('accessCheckFailed', 'Your organisation access could not be checked. Try again in a moment.') }
    : { reason: copy('checkingPolicy', 'Checking who may see this policy…') }
}
