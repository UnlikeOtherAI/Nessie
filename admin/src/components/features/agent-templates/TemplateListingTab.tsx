import {
  AGENT_PACKAGE_SETUP_STEPS,
  AgentPackageSchema,
  NESSIE_RECRUIT_OFFERED_TO,
  type AgentPackage,
  type AgentTemplateDetail,
} from '@nessie/schemas'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useSaveAgentTemplate } from '../../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Checkbox } from '../../primitives/Checkbox'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { Section } from '../../shared/PageBody'
import { TemplateProblems } from './TemplateDialogs'

/**
 * What a person reads before hiring or adding the template, and who it is
 * offered to. A store agent also names its setup rows and whether the team's
 * members may start a chat with it once hired; a ready-made sub-agent
 * the purpose the agent it is added to reads in its roster. Saved as one
 * whole package, like every edit of a template.
 */
export const TemplateListingTab = ({ detail }: { detail: AgentTemplateDetail }) => {
  const { t } = useTranslation('agentStore')
  const save = useSaveAgentTemplate(detail.key)
  const { draft } = detail
  const [summary, setSummary] = useState(draft.summary)
  const [purpose, setPurpose] = useState(draft.purpose ?? '')
  const [teamInterface, setTeamInterface] = useState(draft.interface)
  const [offeredTo, setOfferedTo] = useState(draft.offeredTo)
  const [minimumAge, setMinimumAge] = useState(draft.minimumAge === null ? '' : String(draft.minimumAge))
  const [setupSteps, setSetupSteps] = useState<readonly string[]>(draft.setupSteps ?? [])
  const [membersMayStartChat, setMembersMayStartChat] = useState(draft.membersMayStartChat === true)
  const [attempted, setAttempted] = useState(false)
  const store = draft.placement === 'store'
  const age = minimumAge.trim() === '' ? null : Number(minimumAge)
  const ageInvalid = age !== null && (!Number.isInteger(age) || age < 1 || age > 120)
  const complete = summary.trim().length > 0 && (store || purpose.trim().length > 0) && !ageInvalid

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!complete) return
    const next: AgentPackage = {
      ...draft, interface: teamInterface, minimumAge: age, offeredTo, summary: summary.trim(),
    }
    delete next.purpose
    delete next.setupSteps
    delete next.membersMayStartChat
    if (store) {
      const chosen = AGENT_PACKAGE_SETUP_STEPS.filter((step) => setupSteps.includes(step))
      if (chosen.length > 0) next.setupSteps = chosen
      if (membersMayStartChat) next.membersMayStartChat = true
    } else {
      next.purpose = purpose.trim()
    }
    const parsed = AgentPackageSchema.safeParse(next)
    if (parsed.success) save.mutate({ package: parsed.data, revision: detail.revision })
  }

  return (
    <Section description={t(`templates.listing.description.${draft.placement}`)} title={t('templates.tabs.listing')}>
      <form className="grid max-w-2xl gap-4" data-testid="template-listing" noValidate onSubmit={submit}>
        <FormField error={attempted && !summary.trim() ? t('templates.required') : undefined}
          help={t('templates.listing.summaryHelp')} label={t('templates.listing.summary')} required>
          <Textarea maxLength={400} onChange={(event) => setSummary(event.target.value)} rows={3} value={summary} />
        </FormField>
        {store ? null : (
          <FormField error={attempted && !purpose.trim() ? t('templates.required') : undefined}
            help={t('templates.listing.purposeHelp')} label={t('templates.listing.purpose')} required>
            <Textarea maxLength={1000} onChange={(event) => setPurpose(event.target.value)} rows={3}
              value={purpose} />
          </FormField>
        )}
        {store ? (
          <>
            <FormField label={t('templates.listing.interface')} required>
              <Select onChange={(event) => setTeamInterface(event.target.value as AgentPackage['interface'])}
                value={teamInterface}>
                <option value="work">{t('templates.listing.interfaceWork')}</option>
                <option value="family">{t('templates.listing.interfaceFamily')}</option>
              </Select>
            </FormField>
            <FormField help={t('templates.listing.offeredToHelp')} label={t('templates.listing.offeredTo')} required>
              <Select onChange={(event) => setOfferedTo(event.target.value as AgentPackage['offeredTo'])}
                value={offeredTo}>
                {NESSIE_RECRUIT_OFFERED_TO.map((value) => (
                  <option key={value} value={value}>{t(`templates.listing.offered.${value}`)}</option>
                ))}
              </Select>
            </FormField>
            <FormField error={attempted && ageInvalid ? t('templates.listing.ageInvalid') : undefined}
              help={t('templates.listing.minimumAgeHelp')} label={t('templates.listing.minimumAge')}>
              <Input inputMode="numeric" onChange={(event) => setMinimumAge(event.target.value)}
                value={minimumAge} />
            </FormField>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-[color:var(--tx)]">{t('templates.listing.setup')}</legend>
              <p className="text-xs text-[color:var(--tx2)]">{t('templates.listing.setupHelp')}</p>
              {AGENT_PACKAGE_SETUP_STEPS.map((step) => (
                <Checkbox checked={setupSteps.includes(step)} key={step} label={t(`templates.listing.steps.${step}`)}
                  onChange={(checked) => setSetupSteps(checked
                    ? [...setupSteps, step] : setupSteps.filter((kept) => kept !== step))} />
              ))}
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-[color:var(--tx)]">{t('templates.listing.memberChat')}</legend>
              <p className="text-xs text-[color:var(--tx2)]">{t('templates.listing.memberChatHelp')}</p>
              <Checkbox checked={membersMayStartChat} label={t('templates.listing.memberChatLabel')}
                onChange={setMembersMayStartChat} />
            </fieldset>
          </>
        ) : null}
        {save.isError ? (
          <TemplateProblems error={save.error} message={formErrorMessage(save.error, t('templates.saveFailed'))} />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
            {save.isPending ? t('templates.saving') : t('templates.save')}
          </button>
          {save.isSuccess ? (
            <span className="text-sm text-[color:var(--tx2)]" role="status">{t('templates.saved')}</span>
          ) : null}
        </div>
      </form>
    </Section>
  )
}
