import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { resolveBrowserHomepage } from '@nessie/schemas'

import { localInferenceEnablementState } from '../../../components/features/local-inference/local-inference-enablement-state'
import {
  teamInheritanceChips,
  type InheritanceChip,
} from '../../../components/features/settings/setting-inheritance'
import { Pill } from '../../../components/primitives/Pill'
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { Row, RowList } from '../../../components/shared/RowList'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  useModelTierSettings,
  type ModelTiersSettings,
  type ModelTiersValue,
} from '../../../facades/inference-models/model-tiers'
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
import {
  connectionScopeOptions,
  keyScopeOptions,
  modelScopeOptions,
  ownComputersDoorway,
  teamDoorway,
  type ScopeDoorway,
  type ScopeViewer,
} from '../../../facades/admin-scope/entitlements'

const BROWSER_KEYS = [SETTING_KEYS.browserConnection, SETTING_KEYS.browserHomepage]
const POLICY_KEYS = [SETTING_KEYS.localInferenceEnabled]

/**
 * One setting as it stands for this team. The value and the chips sit under
 * the name rather than beside it, so on a phone they wrap instead of cutting
 * the sentence short or squeezing the name to a few letters. A doorway the
 * viewer may not use is present, greyed and inert, and its value says who can.
 */
const Setting = ({ chips = [], target, title, value }: {
  chips?: readonly InheritanceChip[]
  target: ScopeDoorway
  title: string
  value: string
}) => (
  <Row
    {...('href' in target ? { href: target.href } : { className: 'opacity-60', disabled: true })}
    title={title}
  >
    <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{value}</span>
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
): string => query.isLoading ? t('common.loading') : query.isError ? t('team.overrides.loadFailed') : sentence()

const browserAccountSentence = (lockedAt: SettingScope | null, t: (key: string) => string): string =>
  lockedAt === 'organization'
    ? t('team.overrides.browserOrganization')
    : lockedAt === 'team'
      ? t('team.overrides.browserTeam')
      : t('team.overrides.browserFallback')

/**
 * What this team sets over the organisation, read, not edited: each value in
 * force here, where it comes from and who locked it, and a row that opens the
 * page owning the setting with this team already chosen. The team page never
 * re-implements a setting (docs/plans/2026-09-26-admin-ux-overhaul.md §6.8).
 */
/**
 * The levels' chips at a team. The installation is a source the settings
 * cascade has no scope for, so it earns its own two chips here and the
 * organisation's and the team's stay the shared ones.
 */
const modelTierChips = (
  resolved: ModelTiersSettings['resolved'],
  value: ModelTiersValue | null,
  setupT: (key: string) => string,
): InheritanceChip[] => {
  const { lockedAtScope, setAtScope } = resolved
  return [
    ...(setAtScope === 'installation' ? [{ label: setupT('levels.setByInstallation'), tone: 'muted' as const }] : []),
    ...teamInheritanceChips({
      canEdit: lockedAtScope === null || lockedAtScope === 'team',
      key: 'inference.modelTiers',
      lockedAtScope: lockedAtScope === 'installation' ? null : lockedAtScope,
      lockedHere: false,
      setAtScope: setAtScope === 'installation' ? null : setAtScope,
      value,
    }),
    ...(lockedAtScope === 'installation'
      ? [{ label: setupT('levels.lockedByInstallationChip'), tone: 'warning' as const }]
      : []),
  ]
}

export const TeamOverridesPage = ({ host, team }: { host?: SettingsTabHostProps; team: TeamRecord }) => {
  const { t } = useTranslation('settings')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: setupT } = useTranslation('agentSetup')
  const viewer: ScopeViewer = {  isOrganizationAdmin: useIsOrganizationAdmin() }
  const models = teamDoorway(modelScopeOptions(viewer, [team]), '/admin/models', team.id)
  const connections = teamDoorway(connectionScopeOptions(viewer, [team]), '/admin/connections', team.id)
  const keys = teamDoorway(keyScopeOptions(viewer, [team]), '/admin/keys', team.id)
  // The own-computers policy is an administrator-authored key: its row is read,
  // and opens AI models, only with the organisation-administration standing.
  const ownComputers = ownComputersDoorway(models, useOrganizationAdministration())
  const policyReadable = 'href' in ownComputers
  // Read with the same standing that opens AI models at this team's scope.
  const tiers = useModelTierSettings('team', team.id, 'href' in models)
  const tiersValue = tiers.data?.resolved.value ?? null
  const tiersOn = Boolean(tiersValue?.enabled && tiersValue.tiers.length > 0)
  const browser = useScopedSettings('team', BROWSER_KEYS, team.id)
  const policy = useScopedSettings('team', policyReadable ? POLICY_KEYS : [], team.id)
  const mailboxes = useMailboxConnections()
  const secrets = useSecrets(viewer.isOrganizationAdmin)

  const policySetting = settingFor(policy.data, SETTING_KEYS.localInferenceEnabled)
  const connectionSetting = settingFor(browser.data, SETTING_KEYS.browserConnection)
  const homepageSetting = settingFor(browser.data, SETTING_KEYS.browserHomepage)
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
            title={t('team.overrides.modelsTitle')}
            value={t('team.overrides.modelsValue')}
          />
          <Setting
            chips={tiers.data ? modelTierChips(tiers.data.resolved, tiersValue, setupT) : []}
            target={models}
            title={tiersT('overrides.title')}
            value={'reason' in models
              ? models.reason
              : once(tiers, () => tiersOn
                ? tiersT('overrides.on', { count: tiersValue?.tiers.length ?? 0 })
                : tiersT('overrides.off'), t)}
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
