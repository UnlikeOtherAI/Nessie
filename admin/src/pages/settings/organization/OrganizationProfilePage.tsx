import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentOrganization, useUpdateOrganization } from '../../../facades/organization/hooks'
import { FormField } from '../../../components/shared/FormField'
import { Input } from '../../../components/shared/FormControls'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { LogoPanel } from './LogoPanel'
import { SettingsPanel, type SettingsTabHostProps } from '../../../components/shared/SettingsPanel'
import { SettingsGroup, SettingsLinkRow } from '../../../components/shared/SettingsRows'
import { toFormErrors } from '../../../facades/forms/form-errors'

/**
 * Who the organisation is: its name and its logo.
 *
 * Not its team picture. That belongs to a team, not to the tenant —
 * one organisation holds many — and it is edited on the team's own Profile
 * screen. Offering it here as well was a second surface for one capability, and
 * put a control that rewrites one team's identity on a page about all of
 * them.
 */
export const OrganizationProfilePage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('settings')
  const { t: commonT } = useTranslation('common')
  const { data: organization, isLoading } = useCurrentOrganization()
  const updateOrganization = useUpdateOrganization()

  const [name, setName] = useState('')
  // A refusal about the name itself, said under the field; any other is the status line's.
  const [nameError, setNameError] = useState<string | undefined>(undefined)
  const [refusal, setRefusal] = useState<string | null>(null)
  const confirmedName = useRef(organization?.name)
  useEffect(() => { confirmedName.current = organization?.name }, [organization?.id, organization?.name])

  // Seed the input from the loaded org once per org id. Keying on id (not the
  // whole object) avoids a background refetch — e.g. after a logo save, which
  // shares this query — clobbering a name being typed.
  const organizationId = organization?.id
  useEffect(() => {
    if (organization) {
      setName(organization.name)
    }
    // `organization` is read at this render, never a dependency — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId])

  // Save, leaving the field and Enter share one writer — never per
  // key, because a managed name is relayed to UnlikeOtherAI.
  const autosave = useAutosave<{ name: string }>(
    async (patch) => {
      // Clicking Save also blurs the input. The serial queue sends that value once.
      if (patch.name === confirmedName.current) return false
      const saved = await updateOrganization.mutateAsync(patch)
      confirmedName.current = saved.name
      return saved
    },
    (_patch, error) => {
      const { fieldErrors, formError } = toFormErrors(error)
      setNameError(fieldErrors.name)
      setRefusal(fieldErrors.name ? null : formError ?? t('organization.nameSaveFailed'))
    },
  )
  const commit = () => {
    if (!organization) return
    const next = name.trim()
    // An organisation always has a name: an emptied field goes back to the one it has.
    if (!next || next === organization.name) {
      if (!next) setName(organization.name)
      return
    }
    setName(next)
    setNameError(undefined)
    setRefusal(null)
    autosave.save({ name: next })
  }

  return (
    <SettingsPanel eyebrow={t('organization.organisation')} host={host} title={t('profile.title')}>
      <div className="settings-content-stack">
        <SettingsGroup title={t('organization.name')}>
          <div className="settings-group-inset grid min-w-0 gap-3">
            <FormField
              className="min-w-0"
              error={nameError}
              help={organization?.nameManagedExternally ? t('organization.managedNameHelp') : undefined}
              label={t('organization.organisationName')}
            >
              <Input
                disabled={isLoading}
                onBlur={commit}
                onChange={(event) => {
                  setName(event.target.value)
                  setNameError(undefined)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commit()
                }}
                placeholder={t('organization.organisationName')}
                value={name}
              />
            </FormField>
            <button className="admin-button admin-button-secondary justify-self-start"
              disabled={isLoading} onClick={commit} type="button">
              {commonT('save')}
            </button>
            <SaveStatus error={refusal} onRetry={nameError ? undefined : autosave.retry} state={autosave.state} />
          </div>
        </SettingsGroup>

        <LogoPanel />
        <SettingsGroup title={t('sso.title')}>
          <SettingsLinkRow title={t('sso.title')} description={t('sso.doorway')}
            to="/admin/security?tab=sso" />
        </SettingsGroup>
      </div>
    </SettingsPanel>
  )
}
