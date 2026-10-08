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
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Notice } from '../../../components/primitives/Notice'

const ThemePreview = ({ colors }: { colors: readonly (string | undefined)[] }) => (
  <span aria-hidden="true" className="settings-theme-preview" style={{
    '--theme-preview-rail': colors[0] ?? 'var(--panel)',
    '--theme-preview-accent': colors[1] ?? 'var(--accent)',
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

const THEME_SWATCHES: Record<Exclude<BuiltInTheme, 'organization'>, readonly [string, string, string]> = {
  blckwhte: ['#f8f8f9', '#050505', '#ffffff'], contrast: ['#000000', '#facc15', '#ffffff'],
  daylight: ['#eef2f7', '#2563eb', '#111827'], forest: ['#0a160f', '#047857', '#e5eee8'],
  graphite: ['#101113', '#64748b', '#e5e7eb'], midnight: ['#0f172a', '#2563eb', '#e5e7eb'],
  nebula: ['#2e1132', '#7c3aed', '#d1d2d3'], nessie: ['#0b172a', '#1f6feb', '#ffffff'],
  ocean: ['#07151c', '#0e7490', '#e4eef3'], rose: ['#150b11', '#e11d48', '#f2e4ea'],
  sandstone: ['#f1e9dc', '#b45309', '#2b2018'], sunset: ['#160d0a', '#c2410c', '#f2e7df'],
  system: ['#eef2f7', '#7c3aed', '#111827'],
}
export const ColoursPanel = ({ onUpload }: { onUpload?: () => void }) => {
  const { t } = useTranslation('settings')
  const { organizationTheme, setTheme, theme, themes, followsDefault } = useTheme()
  const { data: organization } = useCurrentOrganization()
  const { data: settings } = useThemeSettings()
  const operations = useThemeOperations()
  const [requestedScope, setScope] = useState<'team' | 'organization'>('team')
  const scope = requestedScope === 'organization' && settings?.canManageOrganization ? 'organization' : 'team'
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
  const remove = async () => {
    if (!deleting) return
    setError('')
    try { await operations.remove.mutateAsync(deleting); setDeleting(null) }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('appearance.custom.failed')); setDeleting(null) }
  }
  const selectedOption = themes.find((option) => option.id === selectedTheme)
  const selectedSwatches = selectedOption?.custom
    ? (['rail', 'accent', 'tx'] as const).map((key) =>
      customThemeColour(customThemeNavigation(selectedOption.custom!.manifest).colors[key]))
    : selectedOption?.id === 'organization'
      ? [organizationTheme?.tokens.rail, organizationTheme?.tokens.accent, organizationTheme?.tokens.tx]
      : THEME_SWATCHES[selectedTheme as Exclude<BuiltInTheme, 'organization'>]

  return <div className="grid gap-4">
    <SettingsGroup title={t('appearance.theme.group')}>
      <SettingsRow
        description={t('appearance.theme.chooseDescription')}
        title={t('appearance.theme.choose')}
      >
        <div className="flex min-w-0 items-center gap-2">
          <ThemePreview colors={selectedSwatches ?? []} />
          <Select aria-label={t('appearance.theme.choose')} className="min-w-40"
            onChange={(event) => setTheme(event.target.value === 'team-default'
              ? 'team-default' : event.target.value as Theme)}
            size="compact" value={followsDefault ? 'team-default' : selectedTheme}>
            <option value="team-default">{t('appearance.custom.useDefault')}</option>
            {themes.map((option) => <option key={option.id} value={option.id}>
              {label(option.id, option.custom)}
            </option>)}
          </Select>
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
              onChange={(event) => setScope(event.target.value as typeof scope)} size="compact" value={scope}>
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
            {themes.filter((option) => scope !== 'organization' || option.custom?.scope !== 'team')
              .map((option) => <option key={option.id} value={option.id}>{label(option.id, option.custom)}</option>)}
          </Select>
        </SettingsRow>
        {themes.filter((option) => option.custom).map((option) => {
          const mayDelete = option.custom && (option.custom.scope === 'team'
            ? settings.canManageTeam : settings.canManageOrganization)
          return mayDelete ? <SettingsRow key={option.id} title={label(option.id, option.custom)}
            description={option.custom?.scope === 'organization' ? t('appearance.custom.organization') : undefined}>
            {defaultTheme === option.id ? <Pill tone="muted">{t('appearance.default')}</Pill> : null}
            <button type="button" className="settings-row-icon-action"
              aria-label={t('appearance.custom.deleteLabel', { name: option.custom!.manifest.name })}
              onClick={() => setDeleting(option.custom!)}><Icon name="trash" /></button>
          </SettingsRow> : null
        })}
      </> : null}
    </SettingsGroup>
    {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
    {settings?.canManageOrganization ? <Link className="w-fit text-sm text-[color:var(--lnk)] hover:underline"
      to="/admin/organisation?tab=appearance">{t(hasOrganizationTheme
        ? 'appearance.editOrganisationTheme' : 'appearance.setupOrganisationTheme')}</Link> : null}
    <ConfirmDialog open={!!deleting} onCancel={() => setDeleting(null)} onConfirm={() => { void remove() }}
      pending={operations.remove.isPending} destructive confirmLabel={t('appearance.custom.delete')}
      cancelLabel={t('appearance.custom.cancel')} title={t('appearance.custom.deleteTitle', { name: deleting?.manifest.name })}
      body={t('appearance.custom.deleteConsequence')} />
  </div>
}
