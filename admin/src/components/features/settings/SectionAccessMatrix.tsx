import { useTranslation } from 'react-i18next'
import { ConfigurableTeamSectionSchema } from '@nessie/schemas'
import { NAV_ITEMS } from '../../../navigation/nav-items'
import { useTeamSectionPolicy } from '../../../facades/users/section-access'
import { Select } from '../../shared/FormControls'
import { Notice } from '../../primitives/Notice'

export function SectionAccessMatrix({ teamId, subject }: { teamId: string; subject?: string }) {
  const { t } = useTranslation('settings')
  const { t: shell } = useTranslation('shell')
  const { policy, update } = useTeamSectionPolicy(teamId, subject)
  return <fieldset className="grid gap-3" disabled={update.isPending}>
    <legend className={subject ? "mb-2 font-medium" : "sr-only"}>{t(subject ? 'sectionAccess.personal' : 'sectionAccess.defaults')}</legend>
    {policy.isLoading ? <span>{t('common.loading')}</span> : null}
    {policy.isError || update.isError ? <Notice tone="danger">{t('members.details.saveFailed')}</Notice> : null}
    {policy.data && NAV_ITEMS.map(({ id }) => {
      const label = shell(id === 'knowledge' ? 'navigation.knowledgeRail' : `navigation.${id}`)
      const parsed = ConfigurableTeamSectionSchema.safeParse(id)
      if (!parsed.success) return <div className="flex items-center justify-between gap-2" key={id}>
        <span>{label}</span><span>{t('sectionAccess.always')}</span>
      </div>
      const section = parsed.data
      const teamDefault = policy.data.defaults.includes(section)
      const value = subject ? policy.data.overrides[section] : teamDefault
      return <label className="flex flex-wrap items-center justify-between gap-2" key={id}>
        <span>{label}</span>
        <Select value={value === undefined ? 'inherit' : String(value)} onChange={event => {
          const next = event.target.value
          update.mutate({ section, allowed: next === 'inherit' ? null : next === 'true' })
        }}>
          {subject ? <option value="inherit">{t(teamDefault ? 'sectionAccess.inheritAllow' : 'sectionAccess.inheritDeny')}</option> : null}
          <option value="true">{t('sectionAccess.allow')}</option>
          <option value="false">{t('sectionAccess.deny')}</option>
        </Select>
      </label>
    })}
  </fieldset>
}
