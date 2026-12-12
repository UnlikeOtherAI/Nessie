import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, resolveBrowserHomepage, TIME_ZONE_SETTING_KEY, timeZoneInForce,
} from '@nessie/schemas'
import { documentPublicLinkPolicyKeys } from '../../../components/features/knowledge/DocumentPublicLinkSettings'

import {
  portraitStyleInForce,
  portraitStyleName,
} from '../../../components/features/agent-portraits/portrait-styles'
import { localInferenceEnablementState } from '../../../components/features/local-inference/local-inference-enablement-state'
import {
  teamInheritanceChips,
  type InheritanceChip,
} from '../../../components/features/settings/setting-inheritance'
import { Notice } from '../../../components/primitives/Notice'
import { Pill } from '../../../components/primitives/Pill'
import { SkeletonBlock } from '../../../components/primitives/Skeleton'
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { Row, RowList } from '../../../components/shared/RowList'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { residencyName } from '../../../components/features/model-tiers/tier-copy'
import { useModelResidency, type ModelResidencySettings } from '../../../facades/inference-models/tiers'
import { useMailboxConnections } from '../../../facades/mailbox-connections/hooks'
import { useOrganizationAdministration } from '../../../facades/organization/hooks'
import { useSecrets } from '../../../facades/secrets/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  type SettingScope,
} from '../../../facades/settings/hooks'
import type { TeamRecord } from '../../../lib/api-client'
import { timeZoneLabel } from '../../../lib/time-zones'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import {
  connectionsDoorway,
  documentSharingDoorway,
  keysDoorway,
  modelsDoorway,
  ownComputersDoorway,
  portraitsDoorway,
  timeZoneDoorway,
  type SettingDoorway,
} from './team-setting-doorways'

/** Where the team runs and who decided: it follows the organisation, chose for itself, or is required to. */
const residencyRowValue = (
  settings: ModelResidencySettings | null,
  t: (key: string, options?: Record<string, unknown>) => string,
  tiersT: (key: string) => string,
): string => {
  if (!settings?.team) return residencyName(settings?.organisation.value ?? 'global', tiersT)
  const residency = residencyName(settings.team.effective, tiersT)
  const source = settings.team.source === 'organisation_required' ? 'required'
    : settings.team.source === 'team' ? 'chosen' : 'follows'
  return t(`team.overrides.residency.${source}`, { residency })
}

const BROWSER_KEYS = [SETTING_KEYS.browserConnection, SETTING_KEYS.browserHomepage]
const POLICY_KEYS = [SETTING_KEYS.localInferenceEnabled]
const PORTRAIT_KEYS = [SETTING_KEYS.agentAvatarStyle]
const TIME_ZONE_KEYS = [TIME_ZONE_SETTING_KEY]

/**
 * One setting as it stands for this team. The value and the chips sit under
 * the name rather than beside it, so on a phone they wrap instead of cutting
 * the sentence short or squeezing the name to a few letters. A doorway the
 * viewer may not use is present, greyed and inert, and its value says who can.
 */
const Setting = ({ chips = [], target, title, value }: {
  chips?: readonly InheritanceChip[]
  target: SettingDoorway
  title: string
  value: ReactNode
}) => (
  <Row
    {...('href' in target ? { href: target.href } : { className: 'opacity-60', disabled: true })}
    title={title}
  >
    <div className="mt-0.5 text-xs text-[color:var(--tx3)]">{value}</div>
    {chips.length > 0 ? (
      <span className="mt-1.5 flex flex-wrap gap-1">
        {chips.map((chip) => (
          <Pill key={chip.label} radius="chip" size="sm" tone={chip.tone} uppercase={false}>
            {chip.label}
          </Pill>
        ))}
      </span>
    ) : null}
  </Row>
)

const Group = ({ children, title }: { children: ReactNode; title: string }) => (
  <section aria-label={title} className="grid gap-2">
    <SectionLabel as="h2">{title}</SectionLabel>
    <RowList label={title}>{children}</RowList>
  </section>
)

/** A value is stated only once its read has answered; a default is not a fact yet. */
const once = (
  query: { isError: boolean; isLoading: boolean },
  sentence: () => string,
  t: (key: string) => string,
): ReactNode => query.isLoading
  ? <div aria-label={t('common.loading')} role="status"><SkeletonBlock className="h-3 w-32" /></div>
  : query.isError ? t('team.overrides.loadFailed') : sentence()

const browserAccountSentence = (lockedAt: SettingScope | null, t: (key: string) => string): string =>
  lockedAt === 'organization'
    ? t('team.overrides.browserOrganization')
    : lockedAt === 'team'
      ? t('team.overrides.browserTeam')
      : t('team.overrides.browserFallback')

/**
 * What this team sets over the organisation, read, not edited: each value in
 * force here, where it comes from and who locked it, and a row that opens the
 * page owning the setting. The team page never re-implements a setting.
 *
 * It is drawn for the team the person is working in. Those pages show that
 * team's values and no other's, so another team's tab says to switch to it
 * rather than summarising settings its rows could not open.
 */
export const TeamOverridesPage = ({ host, team }: { host?: SettingsTabHostProps; team: TeamRecord }) => {
  const { me } = useAuthSession()
  return me?.context.teamId === team.id
    ? <WorkingTeamOverrides host={host} team={team} />
    : <OtherTeamOverrides host={host} team={team} />
}

const OtherTeamOverrides = ({ host, team }: { host?: SettingsTabHostProps; team: TeamRecord }) => {
  const { t } = useTranslation('settings')
  return (
    <SettingsPanel eyebrow={t('team.teams')} host={host} title={t('team.overrides.title')}>
      <Notice data-testid="team-overrides-switch" tone="info">
        {t('team.overrides.switchTeam', { team: team.name })}
      </Notice>
    </SettingsPanel>
  )
}

const WorkingTeamOverrides = ({ host, team }: { host?: SettingsTabHostProps; team: TeamRecord }) => {
  const { t } = useTranslation('settings')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: documentsT } = useTranslation('knowledgeContent')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const models = modelsDoorway(isOrganizationAdmin)
  const connections = connectionsDoorway(isOrganizationAdmin)
  const keys = keysDoorway(isOrganizationAdmin)
  // The own-computers policy is an administrator-authored key: its row is read,
  // and opens AI models, only with the organisation-administration standing.
  const administration = useOrganizationAdministration()
  const ownComputers = ownComputersDoorway(models, administration)
  const sharing = documentSharingDoorway(administration)
  const policyReadable = 'href' in ownComputers
  // Read with the same standing that opens AI models.
  const residency = useModelResidency('team', team.id, 'href' in models)
  const browser = useScopedSettings('team', BROWSER_KEYS, team.id)
  const policy = useScopedSettings('team', policyReadable ? POLICY_KEYS : [], team.id)
  const portraits = useScopedSettings('team', PORTRAIT_KEYS, team.id)
  const timeZones = useScopedSettings('team', TIME_ZONE_KEYS, team.id)
  const publicLinks = useScopedSettings('team', 'href' in sharing ? documentPublicLinkPolicyKeys : [], team.id)
  const mailboxes = useMailboxConnections()
  const secrets = useSecrets(isOrganizationAdmin)

  const policySetting = settingFor(policy.data, SETTING_KEYS.localInferenceEnabled)
  const connectionSetting = settingFor(browser.data, SETTING_KEYS.browserConnection)
  const homepageSetting = settingFor(browser.data, SETTING_KEYS.browserHomepage)
  const portraitSetting = settingFor(portraits.data, SETTING_KEYS.agentAvatarStyle)
  const sharingSetting = settingFor(publicLinks.data, DOCUMENT_PUBLIC_LINKS_SETTING_KEY)
  const portraitStyle = portraitStyleInForce(portraitSetting)
  const timeZoneSetting = settingFor(timeZones.data, TIME_ZONE_SETTING_KEY)
  const timeZoneTarget = timeZoneDoorway(isOrganizationAdmin)
  const teamMailboxes = (mailboxes.data?.connections ?? [])
    .filter((row) => row.scope === 'team' && row.teamId === team.id)
  const ownKeys = (secrets.data ?? []).filter((secret) =>
    secret.scopeType === 'team' && secret.scopeId === team.id && secret.status === 'active')
  const lockedAbove = (secrets.data ?? []).filter((secret) =>
    secret.scopeType === 'organization' && secret.locked && secret.status === 'active')

  return (
    <SettingsPanel
      eyebrow={t('team.teams')}
      host={host}
      subtitle={t('team.overrides.description')}
      title={t('team.overrides.title')}
    >
      <div className="settings-content-stack">
        <Group title={t('team.overrides.modelsGroup')}>
          <Setting
            target={models}
            title={t('team.overrides.residencyTitle')}
            value={'reason' in models
              ? models.reason
              : once(residency, () => residencyRowValue(residency.data ?? null, t, tiersT), t)}
          />
          <Setting
            chips={policyReadable ? teamInheritanceChips(policySetting) : []}
            target={ownComputers}
            title={t('team.overrides.localComputersTitle')}
            value={'reason' in ownComputers
              ? ownComputers.reason
              : once(policy, () => localInferenceEnablementState(policySetting).enabled
                ? t('team.overrides.localComputersAllowed')
                : t('team.overrides.localComputersDisabled'), t)}
          />
        </Group>

        <Group title={t('team.overrides.agentsGroup')}>
          <Setting
            chips={teamInheritanceChips(portraitSetting)}
            target={portraitsDoorway()}
            title={t('team.overrides.portraitTitle')}
            value={once(portraits, () => portraitStyle.preset === 'custom'
              ? t('team.overrides.portraitCustom', { description: portraitStyle.custom })
              : portraitStyleName(portraitStyle, t), t)}
          />
          <Setting
            chips={teamInheritanceChips(timeZoneSetting)}
            target={timeZoneTarget}
            title={t('team.overrides.timeZoneTitle')}
            value={'reason' in timeZoneTarget ? timeZoneTarget.reason : once(timeZones, () => timeZoneLabel(timeZoneInForce({
              value: timeZoneSetting?.value ?? null, setAtScope: timeZoneSetting?.setAtScope ?? null,
            }).timeZone), t)}
          />
        </Group>

        <Group title={t('team.overrides.connectionsGroup')}>
          <Setting
            target={connections}
            title={t('team.overrides.mailboxesTitle')}
            value={once(mailboxes, () => t('team.overrides.mailboxesConnected', { count: teamMailboxes.length }), t)}
          />
          <Setting
            chips={teamInheritanceChips(connectionSetting)}
            target={connections}
            title={t('team.overrides.browserTitle')}
            value={once(browser, () => browserAccountSentence(connectionSetting?.lockedAtScope ?? null, t), t)}
          />
          <Setting
            chips={teamInheritanceChips(homepageSetting)}
            target={connections}
            title={t('team.overrides.homepageTitle')}
            value={once(browser, () => t(homepageSetting?.setAtScope
              ? 'team.overrides.homepageConfigured' : 'team.overrides.homepageDefault', {
              homepage: resolveBrowserHomepage(homepageSetting?.value ?? null),
            }), t)}
          />
        </Group>

        <Group title={documentsT('publicLinks.documents')}>
          <Setting chips={teamInheritanceChips(sharingSetting)} target={sharing}
            title={documentsT('publicLinks.documentSharing')}
            value={'reason' in sharing ? sharing.reason : once(publicLinks, () => documentsT(
              sharingSetting?.value === 'allowed' ? 'publicLinks.policyAllowed' : 'publicLinks.policyOff',
            ), t)} />
        </Group>

        <Group title={t('team.overrides.keysGroup')}>
          <Setting
            chips={'reason' in keys || lockedAbove.length === 0
              ? []
              : [{ label: t('team.overrides.lockedKeys', { count: lockedAbove.length }), tone: 'warning' }]}
            target={keys}
            title={t('team.overrides.keysTitle')}
            value={'reason' in keys
              ? keys.reason
              : once(secrets, () => t('team.overrides.ownKeys', { count: ownKeys.length }), t)}
          />
        </Group>
      </div>
    </SettingsPanel>
  )
}
