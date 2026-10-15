import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { PublishedSkillSummary } from '@nessie/schemas'
import {
  useAgentSkillCatalogue, useAgentSkillCategories, useAgentSkillDocument, type useAgentSkillForm,
} from '../../../../facades/platform-skills/agent-hooks'
import { ApiClientError } from '@nessie/client-core'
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

type Form = ReturnType<typeof useAgentSkillForm>
export const AgentSkillsTab = ({ agentId, form }: { agentId: string; form: Form }) => {
  const { t } = useTranslation('platformSkills'), [params, setParams] = useSearchParams()
  const search = params.get('skillQuery') ?? '', categoryId = params.get('skillCategory') ?? ''
  const skillId = params.get('skill') ?? undefined, path = params.get('skillPath') ?? 'SKILL.md'
  const catalogue = useAgentSkillCatalogue(agentId, search || undefined, categoryId || undefined)
  const categories = useAgentSkillCategories(agentId), document = useAgentSkillDocument(agentId, skillId, path)
  const go = (patch: Record<string, string | null>, replace = true) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) value === null ? next.delete(key) : next.set(key, value)
    return next
  }, { replace })
  const close = () => go({ skill: null, skillPath: null })
  useLocalBack({ active: Boolean(skillId), id: 'agent-skills-reader', label: t('back'), onBack: close, priority: 45 })
  const choose = (skill: PublishedSkillSummary) => {
    const explicit = form.policy?.selections.find(row => row.skillId === skill.id)?.loadMode
    const load = explicit ?? skill.defaultLoadMode ?? (form.policy?.mode === 'all_published' ? 'available' : '')
    return <Select aria-label={t('chooseLoadMode', { name: skill.name })}
      disabled={!form.saved?.canEdit || form.mutation.isPending}
      onChange={event => form.choose(skill.id, event.target.value === '' || event.target.value === 'inherit'
        ? null : event.target.value as 'available' | 'always' | 'excluded')} value={load}>
      {skill.defaultLoadMode ? <><option value="inherit">{t('useDefault')}</option>
        <option value="excluded">{t('excluded')}</option></> : form.policy?.mode === 'selected_only'
        ? <option value="">{t('notSelected')}</option> : null}
      <option value="available">{t('availableOnly')}</option><option value="always">{t('alwaysLoaded')}</option>
    </Select>
  }
  if (form.saved?.supported === false) return <PageBody>
    <p className="text-sm text-[color:var(--tx2)]">{t('unsupportedSkills')}</p>
  </PageBody>
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')} query={form.query}>{() => <>
      <PageBody>
        <div className="grid gap-3">
          <FormField label={t('catalogueMode')}><Select disabled={!form.saved?.canEdit || form.mutation.isPending}
            onChange={event => form.change({ mode: event.target.value as 'all_published' | 'selected_only' })}
            value={form.policy?.mode}>
            <option value="all_published">{t('allPublished')}</option><option
              value="selected_only">{t('selectedOnly')}</option>
          </Select></FormField>
          <p className="text-sm text-[color:var(--tx2)]">{t('agentIntro')} {t('alwaysHelp')}</p>
          {form.saved?.effective.filter(row => row.defaultLoadMode || !row.available).map(row => {
            const explicit = form.policy?.selections.find(choice => choice.skillId === row.skillId)?.loadMode
            return <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--sep)] py-2" key={row.skillId}>
              <div className="min-w-0 flex-1"><span className="font-medium">{row.name}</span>
                {row.classification ? <span className="ml-2"><SkillClassification value={row.classification} /></span> : null}
                <span className="block text-sm text-[color:var(--tx2)]">
                  {t(row.available ? 'defaultSkill' : 'unavailableSkill')}</span></div>
              <div className="w-full sm:w-56"><Select aria-label={t('chooseLoadMode', { name: row.name })}
                disabled={!form.saved?.canEdit || form.mutation.isPending}
                value={explicit ?? (row.defaultLoadMode ? 'inherit' : row.loadMode)} onChange={event => form.choose(row.skillId,
                  event.target.value === 'inherit' || event.target.value === 'remove' ? null
                    : event.target.value as 'available' | 'always' | 'excluded')}>
                {row.defaultLoadMode ? <><option value="inherit">{t(row.defaultLoadMode === 'always'
                  ? 'defaultAlways' : 'useDefault')}</option>
                  <option value="available">{t('availableOnly')}</option><option
                    value="always">{t('alwaysLoaded')}</option>
                  <option value="excluded">{t('excluded')}</option></>
                  : <><option value={row.loadMode}>{t(row.loadMode === 'always'
                    ? 'alwaysLoaded' : 'availableOnly')}</option>
                    <option value="remove">{t('removeSelection')}</option></>}
              </Select></div>
            </div>
          })}
          {form.policy?.unavailableSelections.map(row => <div className="flex flex-wrap items-center gap-3 py-3" key={row.slug}>
            <span className="flex-1">{row.slug} · {t('unavailableSkill')}</span>
            <button className="admin-button admin-button-secondary"
              disabled={!form.saved?.canEdit || form.mutation.isPending} type="button"
              onClick={() => form.change({ unavailableSelections:
                form.policy!.unavailableSelections.filter(choice => choice.slug !== row.slug) })}>
              {t('removeSelection')}</button>
          </div>)}
          <div className="grid grid-cols-2 gap-3">
            <FormField label={t('search')}><Input value={search} onChange={event =>
              go({ skillQuery: event.target.value || null, skillscursor: null, skillstrail: null,
                skillspage: null })} /></FormField>
            <FormField label={t('category')}><Select value={categoryId} onChange={event =>
              go({ skillCategory: event.target.value || null, skillscursor: null, skillstrail: null,
                skillspage: null })}>
              <option value="">{t('allCategories')}</option>
              {(categories.data ?? []).map(category => <option key={category.id}
                value={category.id}>{category.name}</option>)}
            </Select></FormField>
          </div>
          {form.policy?.mode === 'selected_only' && form.policy.selections.length === 0
            ? <p role="status" className="text-sm text-[color:var(--tx2)]">{t('noSelection')}</p> : null}
          <QueryState errorLabel={t('loadError')} loadingLabel={t('loading')} query={catalogue.query}>{() =>
            <SkillCatalogue rows={catalogue.items} onOpen={skill => go({ skill: skill.id, skillPath: null }, false)}
              onClear={search || categoryId ? () => go({ skillQuery: null, skillCategory: null }) : undefined}
              renderControl={choose} />}</QueryState>
        </div>
      </PageBody>
      <PageFooter>
        <PaginationFooter {...catalogue} maxPageSize={20} />
        <FormError>{form.mutation.error ? form.mutation.error instanceof ApiClientError
          && form.mutation.error.status === 409
          ? t('conflict') : t('saveError') : ''}</FormError>
        {form.mutation.error instanceof ApiClientError && form.mutation.error.status === 409 ?
          <button className="admin-button admin-button-secondary" disabled={form.query.isFetching}
            onClick={() => void form.reloadLatest().catch(() => undefined)} type="button">{t('reloadLatest')}</button>
          : null}
        {form.saved?.canEdit ? <div className="flex items-center justify-end gap-3 py-3">
          {form.dirty ? <span className="text-sm text-[color:var(--tx2)]" role="status">{t('unsaved')}</span> : null}
          <button className="admin-button admin-button-primary" disabled={!form.dirty || form.mutation.isPending}
            onClick={() => void form.save().catch(() => undefined)} type="button">{t(form.mutation.isPending
              ? 'saving' : 'saveChanges')}</button>
        </div> : null}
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
