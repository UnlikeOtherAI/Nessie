import './theme-picker.css'
import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { customThemeNavigation, customThemeColour, type UploadedTheme, type ThemeChoice } from '@nessie/schemas'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useThemeSettings, useThemeOperations } from '../../../facades/organization/themes'
import { useTheme } from '../../../providers/ThemeProvider'
import { DEFAULT_THEME } from '../../../providers/theme-resolution'
import type { BuiltInTheme, Theme } from '../../../lib/theme-storage'
import { Pill } from '../../../components/primitives/Pill'
import { Icon } from '../../../components/primitives/icons'
import { Select } from '../../../components/shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import { ConfirmMutationDialog } from '../../../components/shared/ConfirmMutationDialog'
import { Notice } from '../../../components/primitives/Notice'

const ThemePreview = ({ colors }: { colors: readonly (string | undefined)[] }) => (
  <span aria-hidden="true" className="settings-theme-preview" style={{
    '--theme-preview-rail': colors[0] ?? 'var(--panel)',
    '--theme-preview-accent': colors[1] ?? 'var(--accent)',
    '--theme-preview-surface': colors[3] ?? colors[0] ?? 'var(--panel)',
    '--theme-preview-text': colors[2] ?? 'var(--tx)',
  } as CSSProperties}>
    <span className="settings-theme-preview-rail" />
    <span className="settings-theme-preview-page">
      <span className="settings-theme-preview-line" />
      <span className="settings-theme-preview-line short" />
      <span className="settings-theme-preview-action" />
    </span>
  </span>
)

const THEME_SWATCHES: Record<Exclude<BuiltInTheme, 'organization'>, readonly [string, string, string, string?]> = {
  blckwhte: ['#f8f8f9', '#050505', '#ffffff'], contrast: ['#000000', '#facc15', '#ffffff'],
  daylight: ['#eef2f7', '#2563eb', '#111827'], forest: ['#0a160f', '#047857', '#e5eee8'],
  graphite: ['#101113', '#64748b', '#e5e7eb'], midnight: ['#0f172a', '#2563eb', '#e5e7eb'],
  nebula: ['#3d123e', '#853a8c', '#1f1e1f', '#fdfdfd'], nessie: ['#0b172a', '#1f6feb', '#ffffff'],
  ocean: ['#07151c', '#0e7490', '#e4eef3'], rose: ['#150b11', '#e11d48', '#f2e4ea'],
  sandstone: ['#f1e9dc', '#b45309', '#2b2018'], sunset: ['#160d0a', '#c2410c', '#f2e7df'],
  system: ['#eef2f7', '#7c3aed', '#111827'],
}
export const useColourChoices = () => {
  const { t } = useTranslation('settings')
  const { organizationTheme, setTheme, theme, themes, followsDefault } = useTheme()
  const { data: organization } = useCurrentOrganization()
  const { data: settings } = useThemeSettings()
  const operations = useThemeOperations()
  const [requestedScope, setScope] = useState<'team' | 'organization'>('team')
  const scope = (requestedScope === 'organization' || !settings?.canManageTeam) && settings?.canManageOrganization
    ? 'organization' : 'team'
  const [deleting, setDeleting] = useState<UploadedTheme | null>(null)
  const [error, setError] = useState('')
  const hasOrganizationTheme = themes.some((option) => option.id === 'organization')
  const defaultTheme = settings?.effectiveDefault ?? (hasOrganizationTheme ? 'organization' : DEFAULT_THEME)
  const selectedTheme = theme === 'organization' && !hasOrganizationTheme ? DEFAULT_THEME : theme
  const canManage = settings?.canManageTeam || settings?.canManageOrganization
  const label = (id: Theme, custom?: UploadedTheme) => custom?.manifest.name ?? (id === 'organization'
    ? organization?.name ?? t('appearance.theme.organisation') : t(`appearance.themes.${id}.label`))
  const updateDefault = async (value: string) => {
    setError('')
    try { await operations.changeDefault.mutateAsync({ scope, value: value ? value as ThemeChoice : null }) }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('appearance.custom.failed')) }
  }
  const swatchesFor = (option: (typeof themes)[number] | undefined) => option?.custom
    ? (['rail', 'accent', 'tx'] as const).map((key) =>
      customThemeColour(customThemeNavigation(option.custom!.manifest).colors[key]))
    : option?.id === 'organization'
      ? [organizationTheme?.tokens.rail, organizationTheme?.tokens.accent, organizationTheme?.tokens.tx]
      : option ? THEME_SWATCHES[option.id as Exclude<BuiltInTheme, 'organization'>] : []
  // "Use default" leads: it is a choice like any other, drawn in the colours
  // it currently resolves to, so following the team is seen rather than read.
  const choices = [
    { colors: swatchesFor(themes.find((option) => option.id === defaultTheme)),
      label: t('appearance.custom.useDefault'), value: 'team-default' as const },
    ...themes.map((option) => ({
      colors: swatchesFor(option), label: label(option.id, option.custom), value: option.id,
    })),
  ]
  const chosen = followsDefault ? 'team-default' : selectedTheme

  const defaults = themes.filter(option => scope !== 'organization' || option.custom?.scope !== 'team')
  const removable = themes.filter(option => option.custom && (option.custom.scope === 'team'
    ? settings?.canManageTeam : settings?.canManageOrganization))
  return { t, choices, chosen, setTheme, canManage, settings, setScope, scope, updateDefault, defaults, label,
    removable, defaultTheme, hasOrganizationTheme, operations, deleting, setDeleting, error }
}

export const ColoursPanel = ({ onUpload }: { onUpload?: () => void }) => {
  const { t, choices, chosen, setTheme, canManage, settings, setScope, scope, updateDefault, defaults, label,
    removable, defaultTheme, hasOrganizationTheme, operations, deleting, setDeleting, error } = useColourChoices()
  return <div className="grid gap-4">
    <SettingsGroup title={t('appearance.theme.group')}>
      <SettingsRow
        description={t('appearance.theme.chooseDescription')}
        layout="stacked"
        title={t('appearance.theme.choose')}
      >
        <div aria-label={t('appearance.theme.choose')} className="settings-theme-choices" role="radiogroup">
          {choices.map((choice) => (
            <button aria-checked={chosen === choice.value} className="settings-theme-choice"
              key={choice.value} onClick={() => setTheme(choice.value)} role="radio" type="button">
              <ThemePreview colors={choice.colors ?? []} />
              <span className="settings-theme-choice-label">{choice.label}</span>
            </button>
          ))}
        </div>
      </SettingsRow>
      {onUpload ? <SettingsRow layout="compact-action" title={t('appearance.custom.upload')}>
        <button aria-label={t('appearance.custom.upload')} className="settings-row-icon-action"
          onClick={onUpload} title={t('appearance.custom.upload')} type="button">
          <Icon name="upload" />
        </button>
      </SettingsRow> : null}
      {canManage && settings ? <>
        {settings.canManageOrganization && settings.canManageTeam ? (
          <SettingsRow title={t('appearance.custom.defaultFor')}>
            <Select aria-label={t('appearance.custom.defaultFor')} className="min-w-40"
              onChange={(event) => setScope(event.target.value === 'team' ? 'team' : 'organization')}
              size="compact" value={scope}>
              <option value="team">{t('appearance.custom.thisTeam')}</option>
              <option value="organization">{t('appearance.custom.organization')}</option>
            </Select>
          </SettingsRow>
        ) : null}
        <SettingsRow title={t('appearance.theme.defaultTheme')}>
          <Select aria-label={t('appearance.theme.defaultTheme')} className="min-w-40"
            disabled={operations.changeDefault.isPending}
            onChange={(event) => { void updateDefault(event.target.value) }} size="compact"
            value={(scope === 'team' ? settings.teamDefault : settings.organizationDefault) ?? ''}>
            <option value="">{t(scope === 'team' ? 'appearance.custom.inherit' : 'appearance.custom.builtInDefault')}</option>
            {defaults
              .map((option) => <option key={option.id} value={option.id}>{label(option.id, option.custom)}</option>)}
          </Select>
        </SettingsRow>
        {removable.map((option) => {
          return <SettingsRow key={option.id} title={label(option.id, option.custom)}
            description={option.custom?.scope === 'organization' ? t('appearance.custom.organization') : undefined}>
            {defaultTheme === option.id ? <Pill tone="muted">{t('appearance.default')}</Pill> : null}
            <button type="button" className="settings-row-icon-action"
              aria-label={t('appearance.custom.deleteLabel', { name: option.custom!.manifest.name })}
              onClick={() => setDeleting(option.custom!)}><Icon name="trash" /></button>
          </SettingsRow>
        })}
      </> : null}
    </SettingsGroup>
    {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
    {settings?.canManageOrganization ? <Link className="w-fit text-sm text-[color:var(--lnk)] hover:underline"
      to="/admin/organisation?tab=appearance">{t(hasOrganizationTheme
        ? 'appearance.editOrganisationTheme' : 'appearance.setupOrganisationTheme')}</Link> : null}
    <ConfirmMutationDialog
      body={t('appearance.custom.deleteConsequence')}
      cancelLabel={t('appearance.custom.cancel')}
      confirmLabel={t('appearance.custom.delete')}
      errorFallback={t('appearance.custom.failed')}
      mutation={operations.remove}
      onClose={() => setDeleting(null)}
      open={Boolean(deleting)}
      title={t('appearance.custom.deleteTitle', { name: deleting?.manifest.name })}
      variables={deleting}
    />
  </div>
}
