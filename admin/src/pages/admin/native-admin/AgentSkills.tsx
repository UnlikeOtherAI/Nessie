import { useAgentSkillPage } from '../../../components/features/agents/page/AgentSkillsTab'
import { useIsSuperAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { skillChoice, skillSelection, unavailableSkillKey, type SkillChoice } from '../../../facades/platform-skills/skill-choice'
import type { AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent, useAdminList } from './AdminContent'
import { pick, textField } from './AdminFields'
import type { AgentView } from './AgentDetail'
import { skillSource } from './SkillManagement'

type Skill = { id: string; name: string; defaultLoadMode: 'available' | 'always' | null }

export function AgentSkills({ frame, agent }: AgentView) {
  const { t, skills, search, categoryId, skillId, catalogue, categories,
    document, go, close, policy, editable } = useAgentSkillPage(agent.id)
  const { state, footer } = useAdminList()
  const superuser = useIsSuperAdmin()
  const open = useOpenRoute()
  const items = [...frame.items]
  const busy = state({ ...skills.query, refetch: () => {
    void skills.query.refetch()
    void catalogue.query.refetch()
    void categories.refetch()
  } }, formErrorMessage(skills.query.error, t('loadError')), 'policy-')
  if (skills.saved?.supported === false) items.push({ id: 'unsupported', kind: 'notice', label: t('unsupportedSkills') })
  else if (busy) items.push(...busy)
  if (busy || skills.saved?.supported === false) return <AdminContent {...frame} items={items} />
  const switches = (row: Skill, withdrawn = false) => {
    if (!policy) return
    const mode = policy.selections.find(selection => selection.skillId === row.id)?.loadMode
    const choice = skillChoice(policy.mode, row.defaultLoadMode, mode)
    const change = (value: SkillChoice) => skills.save({
      [row.id]: skillSelection(policy.mode, row.defaultLoadMode, value),
    })
    items.push({ id: 'use-' + row.id, kind: 'switchRow', checked: choice.use,
      label: t('canUseSkill', { name: agent.name, skill: row.name }), detail: row.defaultLoadMode ? t('addedByNessie') : undefined,
      run: editable ? () => change({ use: !choice.use, always: !choice.use && row.defaultLoadMode === 'always' }) : undefined })
    if (!withdrawn && choice.use) items.push({ id: 'always-' + row.id, kind: 'switchRow', checked: choice.always,
      label: t('readAtStartSkill', { skill: row.name }),
      run: editable ? () => change({ use: true, always: !choice.always }) : undefined })
  }
  items.push({ id: 'skill-intro', kind: 'notice', label: t('agentIntro', { name: agent.name }) })
  for (const row of skills.saved?.effective ?? []) {
    if (row.available) continue
    items.push({ id: 'withdrawn-' + row.skillId, kind: 'row', label: row.name, detail: t('unavailableSkill'),
      meta: row.classification ? t('classification.' + row.classification) : undefined })
    switches({ ...row, id: row.skillId }, true)
  }
  for (const row of policy?.unavailableSelections ?? []) {
    items.push({ id: 'missing-' + row.slug, kind: 'row', label: row.slug, detail: t('unavailableSkill'),
      choices: editable ? [{ id: 'remove', label: t('removeSelection'),
        run: () => skills.save({ [unavailableSkillKey(row.slug)]: null }) }] : [] })
  }
  const reset = { skillscursor: null, skillstrail: null, skillspage: null }
  items.push(textField('keywords', t('search'), search, value => go({ ...reset, skillQuery: value || null })),
    pick('category', t('category'), categoryId, [{ value: '', label: t('allCategories') },
      ...(categories.data ?? []).map(row => ({ value: row.id, label: row.name }))],
    value => go({ ...reset, skillCategory: value || null })))
  if (skills.failure) items.push({ id: 'skill-error', kind: 'notice', tone: 'danger',
    label: t(skills.failure === 'conflict' ? 'agentConflict' : 'saveError') })
  const loading = state(catalogue.query, t('loadError'), 'skills-')
  if (loading) items.push(...loading)
  else if (catalogue.query.isPlaceholderData) items.push({ id: 'loading', kind: 'loading' })
  else if (!catalogue.items.length) {
    items.push({ id: 'empty', kind: 'empty', label: t('noMatches') })
    if (search || categoryId) items.push({ id: 'clear', kind: 'button', label: t('clearSearch'),
      run: () => go({ ...reset, skillQuery: null, skillCategory: null }) })
  } else for (const row of catalogue.items) {
    items.push({ id: 'skill-' + row.id, kind: 'row', label: row.name, detail: [row.description, row.category,
      row.classification && t('classification.' + row.classification)].filter(Boolean).join('\n'),
      run: () => go({ skill: row.id, skillPath: null }, false) })
    switches(row)
  }
  items.push(...footer({ ...catalogue, maxPageSize: 20 }))
  let sheet: AdminSheet | undefined
  if (skillId) {
    const fields = state(document, t('loadError')) ?? []
    const doc = document.data
    if (!fields.length && doc && doc.skillId === skillId && !document.isPlaceholderData) {
      fields.push({ id: 'source', kind: 'notice', label: t('classification.' + doc.classification) },
        { id: 'body', kind: 'markdown', value: doc.body })
      doc.references.forEach((path, index) => fields.push({ id: 'reference-' + index, kind: 'row',
        label: path, detail: t('references'), run: () => go({ skillPath: path }) }))
      fields.push(...skillSource(t, doc.source))
      if (superuser) fields.push({ id: 'edit', kind: 'button', label: t('editInSkills'),
        run: () => void open('/admin/advanced/skills/' + doc.skillId) })
    }
    fields.push({ id: 'close', kind: 'button', label: t('back'), run: close })
    sheet = { title: doc ? doc.path === 'SKILL.md' ? doc.name : doc.path : t('title'), items: fields, close }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
