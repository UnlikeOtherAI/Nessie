import type { PlatformSkill } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { skillPath } from '../../../facades/platform-skills/hooks'
import { catalogContentCheckText } from '../../../i18n/catalog-content-check'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { PLATFORM_SKILLS_HOME, useSkillWorkspace, type SkillWorkspace } from '../../../components/features/platform-skills/useSkillWorkspace'
import { AdminContent, useAdminList } from './AdminContent'
import { SkillCategories, SkillDetails, SkillImport, skillSource } from './SkillManagement'
import { SkillEditor, SkillHistory, skillReader } from './SkillDocuments'

function classification(skill: PlatformSkill, clean: boolean) {
  if (skill.origin === 'nessie') return 'classification.nessie_made'
  if (skill.endorsed) return 'classification.nessie_approved'
  return clean ? 'classification.checked' : 'classification.public_unverified'
}

export default function PlatformSkills({ publish }: AdminPublisher) {
  const { pathname } = useLocation()
  const [, , , , skillId, , pageId] = pathname.split('/')
  const work = useSkillWorkspace({ skillId, pageId })
  const { t, page, editing, history, skill, folder, category, skillQuery, pagesQuery, pageQuery,
    library, categoriesQuery, mutation, navigate, skillHome } = work
  const { t: common } = useTranslation('common')
  const { state, footer } = useAdminList()
  const [help, explain] = useState(false)
  const items: AdminItem[] = []
  const title = (page?.title === 'SKILL.md' ? skill?.name : page?.title) ?? folder?.title ?? skill?.name ?? t('title')
  const screen = { title, items, publish }
  if (work.forbidden) return <AdminContent {...screen} items={[{ id: 'denied', kind: 'empty',
    label: t('deniedTitle'), detail: t('denied') }]} />
  const queries = skillId ? [skillQuery, pagesQuery, ...(pageId ? [pageQuery] : [])] : [library.query]
  for (const query of [...queries, categoriesQuery.query]) {
    const progress = state(query, t('loadError'))
    if (progress) return <AdminContent {...screen} items={progress} />
  }
  if ((skillId && !skill) || (pageId && !page)) {
    return <AdminContent {...screen} items={[{ id: 'missing', kind: 'empty', label: t('loadError') }]} />
  }
  if (editing && skill) return <SkillEditor {...screen} work={work} key={work.editorDraftIdentity} />
  if (work.error) items.push({ id: 'error', kind: 'notice', label: work.error, tone: 'danger' })
  if (work.notice) items.push({ id: 'success', kind: 'notice', label: work.notice, tone: 'success' })
  if (folder || category) items.push({ id: 'back', kind: 'button', label: t('back'), run: work.backFolder })
  if (skill) {
    items.push({ id: 'root', kind: 'row', label: t('title'), run: () => void navigate(PLATFORM_SKILLS_HOME) })
    items.push({ id: 'skill', kind: 'row', label: skill.name, detail: skill.description,
      run: page || folder ? () => void navigate(skillHome) : undefined })
    for (const parent of work.pathPages) items.push({ id: 'path-' + parent.id, kind: 'row', label: parent.title,
      run: () => void navigate(skillHome + '?folder=' + parent.id) })
    items.push(...publication(work, skill, common('catalogueCheck.bundle')))
    if (page) {
      items.push(...skillReader(work, page), ...skillSource(t, skill.source))
      if (history) return <SkillHistory {...screen} page={page} work={work} />
    } else {
      items.push(...directory(work))
    }
  } else {
    items.push(...catalogue(work), ...footer({ ...library, maxPageSize: 50 }, true))
  }
  items.push({ id: 'help', kind: 'button', label: t('help.guidanceTitle'), run: () => explain(true) })
  if (work.detailsOpen) return <SkillDetails {...screen} work={work} />
  if (work.categoriesOpen) return <SkillCategories {...screen} work={work} />
  if (work.importOpen) return <SkillImport {...screen} work={work} />
  let sheet: AdminSheet | undefined
  const busy = mutation.isPending
  if (help) {
    const close = () => explain(false)
    sheet = { title: t('title'), close, items: [
      { id: 'guidance', kind: 'row', label: t('help.guidanceTitle'), detail: t('help.guidance') },
      { id: 'authority', kind: 'row', label: t('help.authorityTitle'), detail: t('help.authority') },
      { id: 'publishing', kind: 'row', label: t('help.publishTitle'), detail: t('help.publish') },
      { id: 'close', kind: 'button', label: t('close'), run: close },
    ] }
  } else if (skill && work.creatingFolder) {
    const close = () => { if (!busy) work.setCreatingFolder(false) }
    sheet = { title: t('newFolder'), close, items: [
      { id: 'title', kind: 'field', form: 'folder', label: t('name'), value: '', required: true, limit: 160 },
      { id: 'create', kind: 'submit', form: 'folder', primary: true, disabled: busy, label: t('newFolder'),
        run: values => work.operate({ method: 'post', path: skillPath(skill.id) + '/pages', result: 'page',
          body: { kind: 'folder', title: values.title!.trim(), parentPageId: folder?.id ?? null } }, close) },
      { id: 'cancel', kind: 'button', label: t('cancel'), disabled: busy, run: close },
    ] }
  } else if (skill && (work.withdrawOpen || work.archiveOpen)) {
    const withdraw = work.withdrawOpen
    const close = () => {
      if (busy) return
      work.setWithdrawOpen(false)
      work.setArchiveOpen(false)
    }
    const confirm = () => {
      if (withdraw) {
        work.operate({ method: 'post', path: skillPath(skill.id) + '/unpublish',
          body: { revision: skill.revision }, result: 'unpublish' }, () => { close(); work.setNotice(t('withdrawn')) })
      } else {
        const target = page ?? folder
        if (!target) return
        work.operate({ method: 'patch', path: skillPath(skill.id) + '/pages/' + target.id,
          body: { status: 'archived', revision: target.revision }, result: 'page' }, () => {
          close()
          work.setNotice(t('archived'))
          void navigate(skillHome + (target.parentPageId ? '?folder=' + target.parentPageId : ''), { replace: true })
        })
      }
    }
    const action = t(withdraw ? 'unpublish' : 'archive')
    sheet = { title: action, close, items: [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t(withdraw ? 'withdrawWarning' : 'archiveWarning') },
      { id: 'confirm', kind: 'button', danger: true, primary: true, label: action, disabled: busy, run: confirm },
      { id: 'cancel', kind: 'button', label: t('cancel'), disabled: busy, run: close },
    ] }
  }
  if (sheet && work.error) sheet.items.unshift({ id: 'error', kind: 'notice', label: work.error, tone: 'danger' })
  return <AdminContent {...screen} sheet={sheet} />
}

function catalogue(work: SkillWorkspace): AdminItem[] {
  const { t, category, categoryId, categoriesQuery, search, status, library, navigate } = work
  const filters = (values: Record<string, string | null>) => work.go({
    ...values, cursor: null, trail: null, scope: null, page: null,
  })
  const categories = categoriesQuery.items
  const items: AdminItem[] = [
    { id: 'new', kind: 'button', primary: true, label: t('newSkill'), run: () => work.setDetailsOpen(true) },
    { id: 'import', kind: 'button', label: t('importSkills'), run: () => work.setImportOpen(true) },
    { id: 'categories', kind: 'button', label: t('manageCategories'), run: () => work.setCategoriesOpen(true) },
    { id: 'query-' + search, form: 'search', kind: 'field', label: t('search'), value: search, limit: 200 },
    { id: 'search', form: 'search', kind: 'submit', label: t('search'),
      run: values => filters({ query: values['query-' + search]!.trim() || null }) },
    { id: 'category', kind: 'select', label: t('category'),
      selected: categoryId ?? categories.find(row => row.name === category)?.id ?? 'all',
      choices: [{ id: 'all', label: t('allCategories'), run: () => filters({ categoryId: null, category: null }) },
        ...categories.map(row => ({ id: row.id, label: row.name,
          run: () => filters({ categoryId: row.id, category: null }) }))] },
    { id: 'status', kind: 'select', label: t('status'), selected: status || 'all',
      choices: (['all', 'draft', 'published'] as const).map(id => ({ id,
        label: t(id === 'all' ? 'allStatuses' : id), run: () => filters({ status: id === 'all' ? null : id }) })) },
  ]
  const filtered = search || category || categoryId || status
  if (filtered) items.push({ id: 'clear', kind: 'button', label: t('clearSearch'),
    run: () => filters({ query: null, category: null, categoryId: null, status: null }) })
  if (!library.items.length) items.push({ id: 'empty', kind: 'empty',
    label: t(filtered ? 'noMatches' : 'emptyTitle'), detail: filtered ? undefined : t('empty') })
  for (const row of library.items) items.push({ id: row.id, kind: 'row', label: row.name,
    detail: [row.description, row.category, t(classification(row, row.latestReview?.state === 'clean'))].join('\n'),
    meta: t(row.publishedReleaseId ? 'published' : 'draft'), run: () => void navigate(PLATFORM_SKILLS_HOME + '/' + row.id) })
  return items
}

function publication(work: SkillWorkspace, skill: PlatformSkill, bundle: string): AdminItem[] {
  const { t, reviewQuery, mutation, operate, pages, navigate, skillHome } = work
  const review = reviewQuery.data?.review
  const state = review?.state ?? 'notChecked'
  const items: AdminItem[] = [
    { id: 'publication', kind: 'row', label: t(skill.publishedReleaseId ? 'published' : 'draft'),
      detail: t(skill.publishedReleaseId ? 'publishedHelp' : 'draftHelp'),
      meta: t(classification(skill, state === 'clean')) },
    { id: 'check-state', kind: 'row', label: t('checkStatus', { status: t(`check.${state}`) }),
      detail: state === 'blocked' || state === 'uncertain' || state === 'unavailable' || state === 'oversized'
        ? t(`checkHelp.${state}`) : undefined },
  ]
  if (state !== 'clean') review?.units.forEach((unit, index) => {
    if (unit.state === 'clean') return
    const target = pages.find(row => row.kind === 'document' && row.path === unit.path)
    items.push({ id: 'problem-' + index, kind: 'row', label: unit.path === 'bundle' ? bundle : unit.path,
      detail: catalogContentCheckText(unit.criterion),
      run: target ? () => void navigate(skillHome + '/pages/' + target.id + '?edit=1') : undefined })
  })
  const path = skillPath(skill.id)
  const body = { revision: skill.revision }
  items.push(
    { id: 'check', kind: 'button', label: t('checkContent'),
      disabled: mutation.isPending || state === 'pending' || state === 'checking',
      run: () => operate({ method: 'post', path: path + '/check', body, result: 'check' }) },
    { id: 'publish', kind: 'button', label: t('publish'), disabled: mutation.isPending || state !== 'clean',
      run: () => operate({ method: 'post', path: path + '/publish', body, result: 'publish' },
        () => work.setNotice(t('publishedNotice'))) })
  return items
}

function directory(work: SkillWorkspace): AdminItem[] {
  const { t, skill, folder, pages, navigate, skillHome, go } = work
  const items: AdminItem[] = [
    { id: 'details', kind: 'button', label: t('details'), run: () => work.setDetailsOpen(true) },
    { id: 'new-page', kind: 'button', label: t('newDocument'), primary: true, run: () => go({ edit: 'new', title: null }) },
    { id: 'new-folder', kind: 'button', label: t('newFolder'), run: () => work.setCreatingFolder(true) },
  ]
  if (folder) items.push(
    { id: 'edit-folder', kind: 'button', label: t('editFolder'),
      run: () => void navigate(skillHome + '/pages/' + folder.id + '?edit=1') },
    { id: 'archive', kind: 'button', danger: true, label: t('archive'), run: () => work.setArchiveOpen(true) })
  const children = pages.filter(row => row.parentPageId === (folder?.id ?? null))
  if (!children.length) items.push({ id: 'empty', kind: 'empty', label: t('emptyFolder') })
  for (const row of children) items.push({ id: row.id, kind: 'row', label: row.title,
    run: () => void navigate(skillHome + (row.kind === 'folder' ? '?folder=' + row.id : '/pages/' + row.id)) })
  if (skill?.publishedReleaseId) items.push({ id: 'withdraw', kind: 'button', label: t('unpublish'),
    danger: true, run: () => work.setWithdrawOpen(true) })
  return items
}
