import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { customThemeNavigation, customThemeColour, type UploadedTheme, type ThemeChoice } from '@nessie/schemas'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useThemeSettings, useThemeOperations } from '../../../facades/organization/themes'
import { useTheme } from '../../../providers/ThemeProvider'
import { DEFAULT_THEME } from '../../../providers/theme-resolution'
import type { BuiltInTheme, Theme } from '../../../lib/theme-storage'
import { Pill } from '../../../components/primitives/Pill'
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { Icon } from '../../../components/primitives/icons'
import { Select } from '../../../components/shared/FormControls'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Notice } from '../../../components/primitives/Notice'
import { ThemeLogo } from '../../../components/primitives/ThemeLogo'

const THEME_SWATCHES: Record<Exclude<BuiltInTheme, 'organization'>, readonly [string, string, string]> = {
  blckwhte: ['#f8f8f9', '#050505', '#ffffff'], contrast: ['#000000', '#facc15', '#ffffff'],
  daylight: ['#eef2f7', '#2563eb', '#111827'], forest: ['#0a160f', '#047857', '#e5eee8'],
  graphite: ['#101113', '#64748b', '#e5e7eb'], midnight: ['#0f172a', '#2563eb', '#e5e7eb'],
  nebula: ['#2e1132', '#7c3aed', '#d1d2d3'], nessie: ['#0b172a', '#1f6feb', '#ffffff'],
  ocean: ['#07151c', '#0e7490', '#e4eef3'], rose: ['#150b11', '#e11d48', '#f2e4ea'],
  sandstone: ['#f1e9dc', '#b45309', '#2b2018'], sunset: ['#160d0a', '#c2410c', '#f2e7df'],
  system: ['#eef2f7', '#7c3aed', '#111827'],
}
export const ColoursPanel = () => {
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
  return <section className="py-2">
    <SectionLabel>{t('appearance.theme.title')}</SectionLabel>
    {canManage && settings ? <div className="mt-3 flex flex-wrap items-end gap-3">
      {settings.canManageOrganization && settings.canManageTeam ? <label className="grid gap-1 text-sm">
        {t('appearance.custom.defaultFor')}
        <Select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
          <option value="team">{t('appearance.custom.thisTeam')}</option>
          <option value="organization">{t('appearance.custom.organization')}</option>
        </Select>
      </label> : null}
      <label className="grid min-w-0 gap-1 text-sm">
        {t(settings.canManageOrganization && settings.canManageTeam ? 'appearance.theme.title' : 'appearance.custom.teamDefault')}
        <Select disabled={operations.changeDefault.isPending}
          value={(scope === 'team' ? settings.teamDefault : settings.organizationDefault) ?? ''}
          onChange={(event) => { void updateDefault(event.target.value) }}>
          <option value="">{t(scope === 'team' ? 'appearance.custom.inherit' : 'appearance.custom.builtInDefault')}</option>
          {themes.filter((option) => scope !== 'organization' || option.custom?.scope !== 'team').map((option) =>
            <option key={option.id} value={option.id}>{label(option.id, option.custom)}</option>)}
        </Select>
      </label>
    </div> : null}
    <fieldset className="mt-4 border-0 p-0">
    <legend className="sr-only">{t('appearance.theme.legend')}</legend>
    <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <input type="radio" name="theme" checked={followsDefault} onChange={() => setTheme('team-default')} />
      {t('appearance.custom.useDefault')}
    </label>
    {error ? <Notice className="mt-3" role="alert" tone="danger">{error}</Notice> : null}
    <div className="mt-4 grid gap-3 md:grid-cols-3">
      {themes.map((option) => {
        const selected = !followsDefault && selectedTheme === option.id
        const swatch = option.custom ? (['rail', 'accent', 'tx'] as const).map((key) =>
          customThemeColour(customThemeNavigation(option.custom!.manifest).colors[key]))
          : option.id === 'organization' ? [organizationTheme?.tokens.rail, organizationTheme?.tokens.accent, organizationTheme?.tokens.tx]
            : THEME_SWATCHES[option.id as Exclude<BuiltInTheme, 'organization'>]
        const mayDelete = option.custom && (option.custom.scope === 'team' ? settings?.canManageTeam : settings?.canManageOrganization)
        return <div key={option.id} className={`admin-card flex min-w-0 flex-col p-3 focus-within:outline focus-within:outline-2 focus-within:outline-[color:var(--accent)] ${selected ? 'ring-2 ring-[color:var(--accent)]' : ''}`}>
          <label className="block flex-1 cursor-pointer">
            <input type="radio" className="sr-only" name="theme" checked={selected}
              aria-label={label(option.id, option.custom)}
              onChange={() => setTheme(option.id)} value={option.id} />
            {option.custom?.logos ? <div className="mb-2 flex flex-wrap items-center gap-2">
              <ThemeLogo theme={option.custom} /><ThemeLogo theme={option.custom} kind="team" />
            </div> : null}
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words font-semibold">{label(option.id, option.custom)}</span>
              <span aria-hidden="true" className="flex shrink-0 gap-1">{swatch?.map((color, index) =>
                <span key={index} className="h-3 w-3 rounded-full border border-[color:var(--sep)]" style={{ backgroundColor: color }} />)}</span>
            </div>
            {option.custom ? option.custom.scope === 'organization' ? <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('appearance.custom.organization')}</p> : null
              : <p className="mt-1 text-sm text-[color:var(--tx2)]">{t(option.id === 'organization'
                ? 'appearance.theme.organisationDescription' : `appearance.themes.${option.id}.description`)}</p>}
          </label>
          {defaultTheme === option.id || mayDelete ? <div className="mt-auto flex items-center justify-between gap-2 pt-2">
            {defaultTheme === option.id ? <Pill tone="muted">{t('appearance.default')}</Pill> : null}
            {mayDelete ? <button type="button" className="ml-auto flex h-11 w-11 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--overlay)] hover:text-[color:var(--danger-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--accent)]"
              aria-label={t('appearance.custom.deleteLabel', { name: option.custom!.manifest.name })}
              onClick={() => setDeleting(option.custom!)}><Icon name="trash" /></button> : null}
          </div> : null}
        </div>
      })}
    </div>
    </fieldset>
    {settings?.canManageOrganization ? <Link className="mt-3 inline-block text-sm text-[color:var(--lnk)] hover:underline"
      to="/admin/organisation?tab=appearance">{t(hasOrganizationTheme
        ? 'appearance.editOrganisationTheme' : 'appearance.setupOrganisationTheme')}</Link> : null}
    <ConfirmDialog open={!!deleting} onCancel={() => setDeleting(null)} onConfirm={() => { void remove() }}
      pending={operations.remove.isPending} destructive confirmLabel={t('appearance.custom.delete')}
      cancelLabel={t('appearance.custom.cancel')} title={t('appearance.custom.deleteTitle', { name: deleting?.manifest.name })}
      body={t('appearance.custom.deleteConsequence')} />
  </section>
}
