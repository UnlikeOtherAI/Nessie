import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  useAgentSkillCatalogue, useAgentSkillCategories, useAgentSkillDocument, useAgentSkillPolicy,
} from '../../../../facades/platform-skills/agent-hooks'
import {
  skillChoice, skillSelection, unavailableSkillKey, type SkillChoice,
} from '../../../../facades/platform-skills/skill-choice'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { NestedStage } from '../../../../navigation/NestedStage'
import { SkillCatalogue } from '../../platform-skills/SkillCatalogue'
import { PublishedSkillReader } from '../../platform-skills/PublishedSkillReader'
import { SkillClassification } from '../../platform-skills/SkillClassification'
import { QueryState } from '../../../shared/QueryState'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { FormError } from '../../../shared/FormActions'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { SwitchRow } from '../../../shared/SwitchRow'

type SkillRow = { id: string; name: string; defaultLoadMode: 'available' | 'always' | null }

/**
 * Which published skills an agent may use, one switch per skill saved as it is
 * pressed, and once it may, whether every task starts by reading it. A Nessie
 * default is a switch that is already on.
 */
export function useAgentSkillPage(agentId: string) {
  const { t } = useTranslation('platformSkills'), [params, setParams] = useSearchParams()
  const skills = useAgentSkillPolicy(agentId)
  const search = params.get('skillQuery') ?? '', categoryId = params.get('skillCategory') ?? ''
  const skillId = params.get('skill') ?? undefined, path = params.get('skillPath') ?? 'SKILL.md'
  const catalogue = useAgentSkillCatalogue(agentId, search.trim() || undefined, categoryId || undefined)
  const categories = useAgentSkillCategories(agentId), document = useAgentSkillDocument(agentId, skillId, path)
  const go = (patch: Record<string, string | null>, replace = true) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) value === null ? next.delete(key) : next.set(key, value)
    return next
  }, { replace })
  const close = () => go({ skill: null, skillPath: null })
  useLocalBack({ active: Boolean(skillId), id: 'agent-skills-reader', label: t('back'), onBack: close, priority: 45 })
  const policy = skills.policy, editable = Boolean(skills.saved?.canEdit)
  return { t, skills, search, categoryId, skillId, catalogue, categories, document, go, close, policy, editable }
}

export const AgentSkillsTab = ({ agentId, agentName }: { agentId: string; agentName: string }) => {
  const { t, skills, search, categoryId, skillId, catalogue, categories,
    document, go, close, policy, editable } = useAgentSkillPage(agentId)
  const switches = (skill: SkillRow, withAlways = true) => {
    if (!policy) return null
    const loadMode = policy.selections.find(row => row.skillId === skill.id)?.loadMode
    const choice = skillChoice(policy.mode, skill.defaultLoadMode, loadMode)
    // Turned back on, a skill is what it inherits again: a Nessie default as shipped.
    const change = (next: SkillChoice) =>
      skills.save({ [skill.id]: skillSelection(policy.mode, skill.defaultLoadMode, next) })
    return <div className="grid gap-2">
      <SwitchRow checked={choice.use} disabled={!editable} label={t('canUse', { name: agentName })}
        switchLabel={t('canUseSkill', { name: agentName, skill: skill.name })}
        {...(skill.defaultLoadMode ? { description: t('addedByNessie') } : {})}
        onChange={use => change({ use, always: use && skill.defaultLoadMode === 'always' })} />
      {withAlways && choice.use ? <SwitchRow checked={choice.always} disabled={!editable} label={t('readAtStart')}
        switchLabel={t('readAtStartSkill', { skill: skill.name })}
        onChange={always => change({ use: true, always })} /> : null}
    </div>
  }
  if (skills.saved?.supported === false) return <PageBody>
    <p className="text-sm text-[color:var(--tx2)]">{t('unsupportedSkills')}</p>
  </PageBody>
  // A withdrawn skill is not in the catalogue, but an agent that may still use
  // it cannot start a task that reads it, so it stays here to be switched off.
  const withdrawn = skills.saved?.effective.filter(row => !row.available) ?? []
  // One Retry for a shared outage. A missing list of category names alone
  // must not take the filtered catalogue or its switches away.
  const retry = () => {
    if (skills.query.isError) void skills.query.refetch()
    if (catalogue.query.isError) void catalogue.query.refetch()
    if (categories.isError) void categories.refetch()
  }
  const options = categories.isError ? [] : categories.data ?? []
  const missingCategory = categoryId && !options.some(row => row.id === categoryId)
  const categoryName = missingCategory && !catalogue.query.isError
    ? catalogue.items.find(row => row.categoryId === categoryId)?.category : undefined
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <QueryState errorLabel={formErrorMessage(skills.query.error, t('loadError'))} loadingLabel={t('loading')}
      query={{ isError: skills.query.isError, isLoading: skills.query.isLoading, refetch: retry }}>{() => <>
      <PageBody>
        <div className="grid gap-3">
          <p className="text-sm text-[color:var(--tx2)]">{t('agentIntro', { name: agentName })}</p>
          {withdrawn.map(row => <div className="grid gap-2 border-b border-[color:var(--sep)] py-2"
            data-testid="agent-skill-withdrawn" key={row.skillId}>
            <div className="min-w-0"><span className="font-medium">{row.name}</span>
              {row.classification ? <span className="ml-2"><SkillClassification value={row.classification} /></span>
                : null}
              <span className="block text-sm text-[color:var(--tx2)]">{t('unavailableSkill')}</span></div>
            {switches({ id: row.skillId, name: row.name, defaultLoadMode: row.defaultLoadMode }, false)}
          </div>)}
          {policy?.unavailableSelections.map(row => <div className="flex flex-wrap items-center gap-3 py-3"
            key={row.slug}>
            <span className="flex-1">{row.slug} · {t('unavailableSkill')}</span>
            {editable ? <button className="admin-button admin-button-secondary" type="button"
              onClick={() => skills.save({ [unavailableSkillKey(row.slug)]: null })}>
              {t('removeSelection')}</button> : null}
          </div>)}
          <div className="grid grid-cols-2 gap-3">
            <FormField label={t('search')}><Input value={search} onChange={event =>
              go({ skillQuery: event.target.value || null, skillscursor: null, skillstrail: null,
                skillspage: null })} /></FormField>
            <FormField label={t('category')}><Select value={categoryId} onChange={event =>
              go({ skillCategory: event.target.value || null, skillscursor: null, skillstrail: null,
                skillspage: null })}>
              <option value="">{t('allCategories')}</option>
              {missingCategory ? <option value={categoryId} disabled>
                {categoryName ?? (categories.isLoading ? t('loading') : t('categoryUnavailable'))}
              </option> : null}
              {options.map(category => <option key={category.id}
                value={category.id}>{category.name}</option>)}
            </Select></FormField>
          </div>
          {categories.isError && !catalogue.query.isError ? <QueryState query={categories}
            errorLabel={t('categoriesLoadFailed')} loadingLabel={t('loading')}>{() => null}</QueryState> : null}
          {/* A refused press has already been drawn back; this says why. */}
          <FormError>{skills.failure ? t(skills.failure === 'conflict' ? 'agentConflict' : 'saveError') : ''}</FormError>
          <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
            query={{ isError: catalogue.query.isError, isLoading: catalogue.query.isLoading, refetch: retry }}>{() =>
            <SkillCatalogue rows={catalogue.items} onOpen={skill => go({ skill: skill.id, skillPath: null }, false)}
              onClear={search.trim() || categoryId ? () => go({ skillQuery: null, skillCategory: null,
                skillscursor: null, skillstrail: null, skillspage: null }) : undefined}
              renderControl={{ header: t('canUse', { name: agentName }), render: switches, width: '21rem' }} />}
          </QueryState>
        </div>
      </PageBody>
      <PageFooter>
        <PaginationFooter {...catalogue} maxPageSize={20} />
      </PageFooter>
    </>}</QueryState>
    <NestedStage active={Boolean(skillId)} id="agent-skills-reader" label={t('back')} onBack={close} priority={50}>
      {skillId ? <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')}
        query={document}>{() => document.data
        ? <PublishedSkillReader document={document.data} onBack={close}
          onReference={reference => go({ skillPath: reference })} />
        : null}</QueryState> : null}
    </NestedStage>
  </div>
}
