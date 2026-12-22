import { Skeleton } from '../../../components/primitives/Skeleton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  evaluateOrganizationTheme,
  type EvaluatedTheme,
  type OrganizationTheme,
} from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { ColourField } from '../../../components/shared/ColourField'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { FormError } from '../../../components/shared/FormActions'
import { FormField } from '../../../components/shared/FormField'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { Notice } from '../../../components/primitives/Notice'
import { TabBar } from '../../../components/primitives/TabBar'
import { ThemeChecks } from './ThemeChecks'
import {
  useCurrentOrganization,
  useUpdateOrganizationTheme,
} from '../../../facades/organization/hooks'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { useTheme } from '../../../providers/ThemeProvider'
import { SettingsGroup } from '../../../components/shared/SettingsRows'
import { SwitchRow } from '../../../components/shared/SwitchRow'

/**
 * Where an organisation's colours are authored
 * (docs/done/2026-09-05-organisation-custom-theme.md §7).
 *
 * Four seeds; the other forty-eight tokens are derived by `@nessie/schemas` so
 * the API and this screen cannot disagree about what the palette is. Colours
 * only — type, radii, spacing and motion are `:root` in `styles.css` and are
 * not authorable here or anywhere.
 */

// Daylight's values: the most neutral place to start, and valid as they stand.
// Nothing is written until a colour is changed: the first change makes the theme.
const STARTING_THEME: OrganizationTheme = {
  appearance: 'light',
  accent: '#2563eb',
  surface: '#f8fafc',
  sidebar: null,
}

export function useOrganizationAppearance() {
  const { t } = useTranslation('settings')
  const { data: organization, isLoading } = useCurrentOrganization()
  const updateTheme = useUpdateOrganizationTheme()
  const { setPreview } = useTheme()

  const saved = organization?.theme ?? null
  const [draft, setDraft] = useState<OrganizationTheme>(saved ?? STARTING_THEME)
  const [deriveSidebar, setDeriveSidebar] = useState((saved ?? STARTING_THEME).sidebar === null)
  // What the status line says when a write was refused: a theme's or a removal's.
  const [refusal, setRefusal] = useState<string | null>(null)
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  // Seed the form from the saved palette once it arrives, keyed on the palette
  // itself so a background refetch cannot clobber an edit in progress — and
  // never from the answer to this page's own write, which would pull a colour
  // still being dragged back to where it rested.
  const savedKey = saved ? JSON.stringify(saved) : 'none'
  const sentKey = useRef<string | null>(null)
  useEffect(() => {
    if (savedKey === sentKey.current) return
    setDraft(saved ?? STARTING_THEME)
    setDeriveSidebar((saved ?? STARTING_THEME).sidebar === null)
    // `saved` is read at this render, never a dependency: keying on it would
    // re-seed — and so discard an edit in progress — on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey])

  const evaluated = useMemo(() => evaluateOrganizationTheme(draft), [draft])
  const blocking = evaluated.checks.find((check) => check.level === 'blocking')
  const blockingMessage = blocking
    ? t(`organization.checks.${blocking.id}.${blocking.id === 'surface-band'
      ? draft.appearance : 'detail'}`, { ratio: blocking.ratio })
    : undefined

  // The app is the preview: a valid draft is painted onto the real shell, so
  // the sidebar, header, cards and status colours an admin is judging are the
  // ones people will actually see. An invalid draft holds the last valid one,
  // which is what keeps this page readable no matter what is typed.
  const [lastValid, setLastValid] = useState<EvaluatedTheme | null>(null)
  useEffect(() => {
    if (evaluated.valid) setLastValid(evaluated)
  }, [evaluated])
  useEffect(() => {
    setPreview(evaluated.valid ? evaluated : lastValid)
  }, [evaluated, lastValid, setPreview])
  useEffect(() => () => setPreview(null), [setPreview])

  // The palette saves as it is picked (docs/standards/design-system.md →
  // "Settings save as they change"): the whole theme, once it has rested for a
  // moment so a colour dragged across the picker is one write, and only while
  // it passes the checks — a palette that fails one is held, with the rule
  // said under the fields, and sent once it passes. Removing is the same
  // queue, so whichever was asked for last is what the organisation keeps.
  const autosave = useAutosave<{ theme: OrganizationTheme | null }>(
    (patch) => {
      sentKey.current = patch.theme ? JSON.stringify(patch.theme) : 'none'
      return updateTheme.mutateAsync(patch.theme)
    },
    (patch, error) => {
      setRefusal(formErrorMessage(error, t(patch.theme ? 'organization.themeSaveFailed' : 'organization.themeRemoveFailed')))
      // The fields go back to what the organisation holds.
      setDraft(saved ?? STARTING_THEME)
      setDeriveSidebar((saved ?? STARTING_THEME).sidebar === null)
    },
  )
  const { saveAfterRest } = autosave

  const update = (patch: Partial<OrganizationTheme>): void => {
    const next = { ...draft, ...patch }
    setDraft(next)
    setRefusal(null)
    if (evaluateOrganizationTheme(next).valid) saveAfterRest({ theme: next })
  }

  const remove = (): void => {
    setConfirmingRemove(false)
    setRefusal(null)
    autosave.save({ theme: null })
  }

  return { t, organization, isLoading, saved, draft, deriveSidebar, setDeriveSidebar, evaluated, update,
    blockingMessage, refusal, autosave, confirmingRemove, setConfirmingRemove, remove }
}

export const OrganizationAppearancePage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t, organization, isLoading, saved, draft, deriveSidebar, setDeriveSidebar, evaluated, update,
    blockingMessage, refusal, autosave, confirmingRemove, setConfirmingRemove, remove } = useOrganizationAppearance()
  return (
    <SettingsPanel eyebrow={t('organization.organisation')} host={host} title={t('appearance.title')}>
      <div className="settings-content-stack lg:grid lg:grid-cols-2 lg:items-start">
        <SettingsGroup
          description={t('organization.themeDescription', { organization: organization?.name ?? t('organization.organisation') })}
          title={t('appearance.theme.title')}
        >
          {isLoading ? (
            <Skeleton className="mt-2" label={t('common.loading')} variant="detail" />
          ) : (
            <>
              {saved ? null : (
                <Notice className="mt-4" tone="neutral">
                  {t('organization.noTheme')}
                </Notice>
              )}

              <div className="mt-4 grid gap-4">
                <FormField
                  help={t('organization.appearanceHelp')}
                  label={t('organization.appearance')}
                >
                  {/* One field of an unsaved draft, so its value is component
                      state rather than a URL param: this page is already
                      `?tab=appearance`, and a second `tab` would collide with
                      the one the organisation screen owns. Allowlisted in
                      admin/test/tab-param.test.ts. */}
                  <div className="flex">
                    <TabBar
                      ariaLabel={t('organization.appearance')}
                      collapse="never"
                      items={[
                        { label: t('organization.light'), value: 'light' as const },
                        { label: t('organization.dark'), value: 'dark' as const },
                      ]}
                      onChange={(appearance) => update({ appearance })}
                      role="radiogroup"
                      value={draft.appearance}
                    />
                  </div>
                </FormField>

                <FormField
                  help={t('organization.accentHelp')}
                  label={t('organization.accent')}
                >
                  <ColourField
                    label={t('organization.accent')}
                    onChange={(accent) => update({ accent })}
                    value={draft.accent}
                  />
                </FormField>

                <FormField
                  help={t('organization.backgroundHelp')}
                  label={t('organization.background')}
                >
                  <ColourField
                    label={t('organization.background')}
                    onChange={(surface) => update({ surface })}
                    value={draft.surface}
                  />
                </FormField>

                <FormField
                  help={t('organization.sidebarHelp')}
                  label={t('organization.sidebar')}
                >
                  <div className="grid gap-2">
                    <SwitchRow
                      checked={deriveSidebar}
                      label={t('organization.deriveSidebar')}
                      onChange={(derive) => {
                        setDeriveSidebar(derive)
                        update({ sidebar: derive ? null : evaluated.tokens.sb })
                      }}
                    />
                    <ColourField
                      disabled={deriveSidebar}
                      label={t('organization.sidebar')}
                      onChange={(sidebar) => update({ sidebar })}
                      value={draft.sidebar ?? evaluated.tokens.sb}
                    />
                  </div>
                </FormField>
              </div>

              <div className="mt-4 grid gap-2">
                <FormError>{blockingMessage}</FormError>
                <SaveStatus error={refusal} onRetry={autosave.retry} state={autosave.state} />
                {saved ? (
                  <button
                    className="admin-button admin-button-secondary admin-button-danger admin-button-compact justify-self-start"
                    disabled={autosave.state === 'saving'}
                    onClick={() => setConfirmingRemove(true)}
                    type="button"
                  >
                    {t('organization.removeTheme')}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </SettingsGroup>

        <section className="grid gap-4 content-start">
          <Notice tone="info">
            {t('organization.previewNotice', { organization: organization?.name ?? t('organization.organisation') })}
          </Notice>
          <ThemeChecks evaluated={evaluated} />
        </section>
      </div>

      <ConfirmDialog
        body={t('organization.removeThemeConfirmation', { organization: organization?.name ?? t('organization.organisation') })}
        confirmLabel={t('organization.removeTheme')}
        destructive
        onCancel={() => setConfirmingRemove(false)}
        onConfirm={remove}
        open={confirmingRemove}
        pending={autosave.state === 'saving'}
        title={t('organization.removeThemeTitle')}
      />
    </SettingsPanel>
  )
}
