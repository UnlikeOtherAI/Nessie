import type { PlatformSkillPage } from '@nessie/schemas'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { skillPath, usePlatformSkillDenial, usePlatformSkillVersions } from '../../../facades/platform-skills/hooks'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { referencePage } from '../../../components/features/platform-skills/document-model'
import type { SkillWorkspace } from '../../../components/features/platform-skills/useSkillWorkspace'
import { AdminContent, useAdminList } from './AdminContent'

type Props = AdminScreen & AdminPublisher & { work: SkillWorkspace }

export function skillReader(work: SkillWorkspace, page: PlatformSkillPage): AdminItem[] {
  const { t: skills, navigate, skillHome, go } = work
  const body = page.latestVersion?.body ?? ''
  const items: AdminItem[] = [
    { id: 'edit', kind: 'button', label: skills('edit'), primary: true, run: () => go({ edit: '1' }) },
    { id: 'history', kind: 'button', label: skills('history'), run: () => go({ history: '1' }) },
    { id: 'body', kind: 'markdown', value: body },
  ]
  // Resolve bundle links only against this skill's active tree. External links
  // remain with the platform's Markdown reader.
  const references = new Map<string, PlatformSkillPage>()
  for (const match of body.matchAll(/\]\(([^)\s]+)\)/gu)) {
    const target = referencePage(match[1], page, work.pages)
    if (target) references.set(target.id, target)
  }
  for (const target of references.values()) items.push({ id: 'ref-' + target.id, kind: 'row',
    label: target.title, detail: skills('references'), run: () => void navigate(skillHome + '/pages/' + target.id) })
  items.push({ id: 'archive', kind: 'button', danger: true, label: skills('archive'), run: () => work.setArchiveOpen(true) })
  return items
}

export function SkillHistory({ work, page, ...screen }: Props & { page: PlatformSkillPage }) {
  const { t: docs, i18n } = useTranslation('knowledgeContent')
  const history = usePlatformSkillVersions(page.skillId, page.id, true)
  usePlatformSkillDenial(history.query.error)
  const { state, footer } = useAdminList()
  const [selected, select] = useState<string>()
  const version = history.items.find(row => row.id === selected) ?? history.items[0]
  const close = () => {
    if (!work.mutation.isPending) work.go({ history: null })
  }
  const pending = state(history.query, work.t('loadError'))
  const items: AdminItem[] = pending ?? []
  if (work.error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: work.error })
  if (!pending && version) {
    items.push(
      { id: 'versions', kind: 'select', label: docs('versions'), selected: version.id,
        choices: history.items.map(row => ({ id: row.id, label: docs('versionNumber', { number: row.versionNumber }),
          run: () => select(row.id) })) },
      { id: 'version', kind: 'row', label: docs('versionCreatedBy', {
        date: new Date(version.createdAt).toLocaleString(i18n.language), author: work.t(`author.${version.authorType}`),
      }), detail: version.changeComment ?? undefined },
      { id: 'content', kind: 'markdown', value: version.body },
      { id: 'restore', kind: 'button', primary: true, label: docs('restoreAsNewVersion'),
        disabled: work.mutation.isPending || version.id === page.latestVersion?.id,
        run: () => work.operate({ method: 'post', path: skillPath(page.skillId) + '/pages/' + page.id + '/restore',
          body: { versionId: version.id, revision: page.revision }, result: 'page' },
        () => { close(); work.setNotice(work.t('restored')) }) },
      ...footer({ ...history, maxPageSize: 50 }, true))
  }
  items.push({ id: 'close', kind: 'button', label: work.t('close'), disabled: work.mutation.isPending, run: close })
  return <AdminContent {...screen} sheet={{ title: work.t('history'), items, close }} />
}

export function SkillEditor({ work, publish }: Props) {
  const { t: docs } = useTranslation('knowledgeContent')
  const { page, folder, skill, pages, editorDraftIdentity, params, closeEditor } = work
  const isFolder = page?.kind === 'folder'
  const key = draftKey('kb-page', editorDraftIdentity)
  const { draft, setDraft, readDraft, clear } = useDraft(key, { initial: {
    title: page?.title ?? params.get('title') ?? 'instructions.md', body: page?.latestVersion?.body ?? '',
    labels: '', labelInput: '', changeComment: '', parentPageId: page ? page.parentPageId : folder?.id ?? null,
  } })
  const [missing, warn] = useState(false)
  const [sending, lock] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const fields = (values: FormValues) => ({ ...readDraft(), title: values.title!, body: values.body ?? '',
    changeComment: values.comment ?? '' })
  const change = (values: FormValues) => {
    setDraft(fields(values))
    warn(false)
  }
  const submit = async (values: FormValues) => {
    if (sending || !values.title!.trim()) { warn(!values.title!.trim()); return }
    const submitted = fields(values)
    setDraft(submitted)
    lock(true)
    let ownsLocation = () => true
    const ownsCurrentDraft = () => mounted.current && ownsLocation()
      && JSON.stringify(readDraft()) === JSON.stringify(submitted)
    try {
      await work.saveDocument({ ...submitted, title: submitted.title.trim(),
        labels: [], changeComment: submitted.changeComment.trim() || null }, false, {
        bindEditorOwner: guard => { ownsLocation = guard }, ownsCurrentDraft,
        completeDraft: () => {
          if (!ownsCurrentDraft()) return false
          clear()
          return true
        },
      })
    } catch {
      // The shared mutation reports permission, conflict and validation failures.
    } finally {
      lock(false)
    }
  }
  const destinations = pages.filter(row => row.kind === 'folder' && row.id !== page?.id
    && (!isFolder || !row.path.startsWith(page.path + '/')))
  const form = 'document'
  const items: AdminItem[] = [
    { id: 'title', kind: 'field', form, value: draft.title, required: true, limit: 160, disabled: sending,
      label: docs('documentTitle'), error: missing ? docs('titleRequired') : undefined, run: change },
    { id: 'parent', kind: 'select', label: work.t('location'), selected: draft.parentPageId ?? 'root',
      choices: [{ id: 'root', label: skill?.name ?? work.t('title'),
        run: () => { if (!sending) setDraft(value => ({ ...value, parentPageId: null })) } },
      ...destinations.map(row => ({ id: row.id, label: row.path,
        run: () => { if (!sending) setDraft(value => ({ ...value, parentPageId: row.id })) } }))] },
  ]
  if (!isFolder) items.push(
    { id: 'body', kind: 'area', form, label: docs('documentBody'), value: draft.body, disabled: sending,
      limit: 200_000, run: change },
    { id: 'comment', kind: 'field', form, label: docs('changeComment'), value: draft.changeComment,
      disabled: sending, limit: 500, run: change })
  if (work.error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: work.error })
  items.push(
    { id: 'save', kind: 'submit', form, label: docs(page ? 'saveVersion' : 'save'), disabled: sending,
      primary: true, run: values => void submit(values) },
    { id: 'cancel', kind: 'button', label: work.t('cancel'), disabled: sending, run: closeEditor })
  return <AdminContent publish={publish} items={items} title={isFolder ? work.t('editFolder')
    : docs(page ? 'editDocument' : 'newDocument')} />
}
